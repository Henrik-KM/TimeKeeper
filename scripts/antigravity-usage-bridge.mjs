import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANTIGRAVITY_INBOX_PATH } from '../src/features/antigravity/inbox.mjs';
import { ANTIGRAVITY_FOCUS_POLICY } from '../src/features/antigravity/policy.mjs';
import {
  buildAntigravityRecords,
  readAntigravityConversations
} from './antigravity-usage-core.mjs';
import {
  buildOptions,
  fetchCodexConfig,
  parseArgs,
  putGitHubJsonFile,
  readJsonFile,
  writeJsonFile
} from './codex-usage-bridge.mjs';
import { getLocalLookbackStart } from './codex-usage-core.mjs';

const LOOKBACK_DAYS = 30;

function buildAntigravityBridgeOptions(args) {
  const localStateRoot = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'TimeKeeper')
    : path.join(os.homedir(), '.timekeeper');
  const dataDir = args.dataDir || process.env.TIMEKEEPER_ANTIGRAVITY_DATA_DIR;
  const geminiRoot = path.join(os.homedir(), '.gemini');
  return {
    ...buildOptions(args),
    roots: dataDir
      ? [path.resolve(dataDir)]
      : ['antigravity', 'antigravity-cli', 'antigravity-ide'].map((name) =>
          path.join(geminiRoot, name)
        ),
    statePath:
      args.statePath ||
      process.env.TIMEKEEPER_ANTIGRAVITY_STATE_PATH ||
      path.join(localStateRoot, 'antigravity-usage-bridge-state.json')
  };
}

export async function buildAntigravityInboxPayload(options, now = new Date()) {
  const config = await fetchCodexConfig(options);
  if (!config) return { skipped: true, reason: 'published config unavailable' };
  if (!options.dryRun && config.antigravity?.enabled !== true) {
    return { skipped: true, reason: 'Antigravity integration is off' };
  }
  const rangeStart = getLocalLookbackStart(now, LOOKBACK_DAYS);
  const records = buildAntigravityRecords({
    conversations: await readAntigravityConversations(options.roots),
    trackedProjects: config.trackedProjects,
    mappings: config.mappings,
    rangeStart,
    now
  });
  return {
    version: 2,
    focusPolicyVersion: ANTIGRAVITY_FOCUS_POLICY.version,
    source: 'timekeeper-antigravity-bridge',
    machineId: options.machineId,
    updatedAt: now.toISOString(),
    rangeStart: rangeStart.toISOString(),
    lookbackDays: LOOKBACK_DAYS,
    records
  };
}

export async function runAntigravityUsageBridge(args = parseArgs()) {
  if (args.help) {
    process.stdout.write(
      'Usage: node scripts/antigravity-usage-bridge.mjs [--dry-run] [--force] [--data-dir=path]\n'
    );
    return;
  }
  const options = buildAntigravityBridgeOptions(args);
  const payload = await buildAntigravityInboxPayload(options);
  if (payload.skipped) {
    process.stdout.write(
      'Antigravity bridge skipped: ' + payload.reason + '\n'
    );
    return payload;
  }
  if (options.dryRun) {
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    return payload;
  }
  if (!payload.records.length) {
    process.stdout.write(
      'Antigravity bridge found no mapped, completed activity in the last 30 days.\n'
    );
    return payload;
  }
  const key = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        options.repository,
        options.branch,
        options.machineId,
        payload.records
      ])
    )
    .digest('hex');
  const state = await readJsonFile(options.statePath, {});
  if (!options.force && state.lastPayloadKey === key) {
    process.stdout.write(
      'Antigravity bridge unchanged: ' + payload.records.length + ' records\n'
    );
    return payload;
  }
  await putGitHubJsonFile({
    options,
    pathValue: ANTIGRAVITY_INBOX_PATH + '/' + options.machineId + '.json',
    payload,
    message: 'Update TimeKeeper Antigravity inbox [skip ci]'
  });
  await writeJsonFile(options.statePath, { lastPayloadKey: key });
  process.stdout.write(
    'Antigravity bridge published ' + payload.records.length + ' records\n'
  );
  return payload;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runAntigravityUsageBridge().catch((error) => {
    process.stderr.write(
      'Antigravity bridge failed: ' + (error.message || error) + '\n'
    );
    process.exitCode = 1;
  });
}
