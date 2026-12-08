import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import {
  ANTIGRAVITY_FOCUS_POLICY,
  normalizeAntigravityModel
} from '../../src/features/antigravity/policy.mjs';
import { runAntigravityUsageBridge } from '../../scripts/antigravity-usage-bridge.mjs';
import {
  buildAntigravityRecords,
  readAntigravityConversations
} from '../../scripts/antigravity-usage-core.mjs';
import {
  importAntigravityInboxRecords,
  normalizeAntigravityIntegration
} from '../../src/features/antigravity/inbox.mjs';
import {
  computeRollingPersonalHourlyRate,
  computeRollingSourceTotals,
  groupTimeEntries
} from '../../src/features/time-usage/core.mjs';

const SESSION = '11111111-2222-4333-8444-555555555555';
const CHILD = '11111111-2222-4333-8444-666666666666';
const MIRROR = '11111111-2222-4333-8444-777777777777';
const WORKSPACE = 'file:///C%3A/Users/test/GitHub/Example/workspace';
const NOW = new Date();
NOW.setHours(12, 0, 0, 0);
const START = new Date(NOW);
START.setDate(START.getDate() - 1);
const time = (seconds) => new Date(START.getTime() + seconds * 1000);
const projects = [{ projectId: 'example', name: 'Example' }];

function varint(value) {
  const bytes = [];
  while (value >= 128) {
    bytes.push((value % 128) + 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
  return Buffer.from(bytes);
}

function field(tag, value) {
  if (typeof value === 'number')
    return Buffer.concat([varint(tag * 8), varint(value)]);
  const bytes = Buffer.from(value);
  return Buffer.concat([varint(tag * 8 + 2), varint(bytes.length), bytes]);
}

function timestamp(tag, seconds) {
  return field(tag, field(1, time(seconds).getTime() / 1000));
}

/** @param {{start: number, end?: number, tool?: string, source?: number, queued?: number}} step */
function metadata({ start, end, tool, source = 2, queued }) {
  return Buffer.concat([
    timestamp(1, queued ?? start),
    field(3, source),
    ...(tool ? [field(4, field(2, tool))] : []),
    ...(end === undefined ? [] : [timestamp(8, end)]),
    ...(queued === undefined ? [] : [timestamp(32, start)])
  ]);
}

function planner(tool) {
  return field(
    20,
    tool ? field(7, field(2, tool)) : field(1, 'private response text')
  );
}

function generation(
  indices,
  { alias = '', display = '', modelEnum = '' } = {}
) {
  const identity = [];
  if (alias) identity.push(field(19, alias));
  if (display) identity.push(field(21, display));
  if (modelEnum)
    identity.push(
      field(20, Buffer.concat([field(1, 'model_enum'), field(2, modelEnum)]))
    );
  return Buffer.concat([
    field(1, Buffer.concat(identity)),
    field(
      2,
      Array.isArray(indices) ? Buffer.concat(indices.map(varint)) : indices
    )
  ]);
}

async function makeDatabase(root, id, parent = '') {
  await fs.mkdir(path.join(root, 'conversations'), { recursive: true });
  const db = new DatabaseSync(path.join(root, 'conversations', id + '.db'));
  db.exec(
    'CREATE TABLE trajectory_metadata_blob (id TEXT, data BLOB); CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB); CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)'
  );
  db.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(
    Buffer.concat([
      field(1, field(1, WORKSPACE)),
      ...(parent ? [field(5, parent)] : [])
    ])
  );
  const add = db.prepare('INSERT INTO steps VALUES (?, ?, 3, ?, ?)');
  add.run(0, 14, metadata({ start: 0, source: 4 }), null);
  add.run(1, 15, metadata({ start: 5, end: 10 }), planner('run_command'));
  add.run(
    2,
    21,
    metadata({ start: 22, end: 42, tool: 'run_command', queued: 12 }),
    null
  );
  add.run(3, 15, metadata({ start: 45, end: 50 }), planner('notify_user'));
  add.run(4, 132, metadata({ start: 51, end: 180, tool: 'notify_user' }), null);
  add.run(5, 15, metadata({ start: 181, end: 185 }), planner());
  add.run(6, 14, metadata({ start: 400, source: 4 }), null);
  add.run(7, 15, metadata({ start: 403, end: 414 }), planner());
  add.run(8, 14, metadata({ start: 2000, source: 4 }), null);
  add.run(9, 15, metadata({ start: 2003, end: 2010 }), planner());
  const model = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
  model.run(
    0,
    generation([1, 2], {
      alias: 'gemini-pro-default',
      display: 'Gemini 4 Carbon (High)'
    })
  );
  model.run(
    1,
    generation([3, 4], {
      alias: 'gemini-4-neon-xhigh',
      modelEnum: 'MODEL_PLACEHOLDER_M535'
    })
  );
  model.run(2, generation([5], { modelEnum: 'MODEL_PLACEHOLDER_M535' }));
  model.run(3, generation(7, { alias: 'gemini-4-hydrogen-tiered-high' }));
  model.run(4, generation([9], { alias: 'claude-opus-5-5-thinking' }));
  db.close();
}

async function makeTranscript(root) {
  const summaries = new DatabaseSync(
    path.join(root, 'conversation_summaries.db')
  );
  summaries.exec(
    'CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT)'
  );
  summaries
    .prepare('INSERT INTO conversation_summaries VALUES (?, ?)')
    .run(MIRROR, JSON.stringify([WORKSPACE]));
  summaries.close();
  const logs = path.join(root, 'brain', MIRROR, '.system_generated', 'logs');
  await fs.mkdir(logs, { recursive: true });
  await fs.writeFile(
    path.join(logs, 'transcript.jsonl'),
    [
      JSON.stringify({
        type: 'USER_INPUT',
        source: 'USER_EXPLICIT',
        created_at: time(0),
        content: 'private prompt'
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        created_at: time(38),
        model: 'Gemini 3.1 Pro (High)',
        tool_calls: [
          {
            name: 'run_command',
            args: { CommandLine: 'Start-Sleep -Seconds 120' }
          }
        ]
      }),
      JSON.stringify({
        type: 'RUN_COMMAND',
        source: 'MODEL',
        created_at: time(158),
        content: 'private tool output'
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        created_at: time(159),
        content: 'private response'
      }),
      '{"partial":'
    ].join('\n')
  );
}

test('uses the shared focus tiers for equivalent model families and ignores thinking level', () => {
  const factors = ANTIGRAVITY_FOCUS_POLICY.modelFactors;
  const resolve = (model) =>
    factors[normalizeAntigravityModel(model) || 'unknown'];
  for (const [model, factor] of [
    ['Gemini 4 Carbon (Medium)', 0.75],
    ['gemini-4-neon-xhigh', 0.5],
    ['gemini-4-neon-low', 0.5],
    ['Gemini 3.1 Pro (High)', 0.5],
    ['gemini-4-argon-high', 0.4],
    ['gemini-3-flash-b', 0.4],
    ['Gemini 4 Hydrogen (High)', 0.3],
    ['gemini-3.1-flash-lite', 0.3],
    ['claude-fable', 0.75],
    ['Claude Opus 5.5 (Thinking)', 0.5],
    ['claude-sonnet-5-5', 0.4],
    ['claude-haiku-4-5', 0.3],
    ['gpt-6.2-astra', 0.75],
    ['GPT 6.2 Sol', 0.5],
    ['gpt-6.1-terra', 0.4],
    ['gpt-luna', 0.3],
    ['gemini-pro-orchestrator', 0.4],
    ['unavailable', 0.4]
  ]) {
    assert.equal(resolve(model), factor, String(model));
  }
});

test('reads native Antigravity timing and legacy summaries without double-counting copies or subagents', async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), 'timekeeper-antigravity-')
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cli = path.join(root, 'antigravity-cli');
  await makeDatabase(root, SESSION);
  await makeDatabase(cli, SESSION);
  await makeDatabase(cli, CHILD, SESSION);
  await makeTranscript(root);
  const conversations = await readAntigravityConversations([
    root,
    cli,
    path.join(root, 'missing')
  ]);
  const records = buildAntigravityRecords({
    conversations,
    trackedProjects: projects,
    now: NOW
  });
  assert.equal(conversations.length, 3);
  assert.equal(records.length, 3);
  const first = records.find(
    (record) =>
      record.sessionId === SESSION && record.startTime === time(0).toISOString()
  );
  assert.equal(first.wallSeconds, 59);
  assert.equal(first.effectiveSeconds, 34);
  assert.deepEqual(first.modelBreakdown, [
    { model: 'gemini-4-carbon', wallMs: 32000 },
    { model: 'gemini-4-hydrogen', wallMs: 14000 },
    { model: 'gemini-4-neon', wallMs: 13000 }
  ]);
  assert.equal(first.endTime, time(414).toISOString());
  const transcriptRecord = records.find(
    (record) => record.sessionId === MIRROR
  );
  assert.equal(transcriptRecord.wallSeconds, 38);
  assert.equal(transcriptRecord.effectiveSeconds, 19);
  assert.deepEqual(transcriptRecord.modelBreakdown, [
    { model: 'gemini-pro', wallMs: 38000 }
  ]);
  assert.equal(
    records.some(({ sessionId }) => sessionId === CHILD),
    false
  );
  assert.equal(first.repoName, 'workspace');
  assert.match(first.id, /^antigravity:[0-9a-f]{32}$/);
  assert.doesNotMatch(
    JSON.stringify(records),
    /private|Users|file:\/\/|Start-Sleep/
  );
  const recent = buildAntigravityRecords({
    conversations,
    trackedProjects: projects,
    rangeStart: time(1),
    now: time(2500)
  });
  assert.equal(recent.length, 0);
  assert.equal(
    buildAntigravityRecords({ conversations, trackedProjects: [], now: NOW })
      .length,
    0
  );
});

test('publishes the matched Antigravity inbox once and imports from multiple machines idempotently', async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), 'timekeeper-antigravity-')
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await makeDatabase(root, SESSION);
  const messages = [];
  const writes = [];
  let enabled = false;
  const config = () => ({
    trackedProjects: projects,
    antigravity: { enabled }
  });
  t.mock.method(process.stdout, 'write', (message) => {
    messages.push(String(message));
    return true;
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    if (target.pathname.endsWith('/timekeeper-codex-config.json')) {
      return Response.json({
        content: Buffer.from(JSON.stringify(config())).toString('base64')
      });
    }
    assert.ok(
      target.pathname.endsWith('/timekeeper-antigravity-inbox/fixture.json')
    );
    if (options.method === 'PUT') {
      const body = JSON.parse(options.body);
      writes.push(JSON.parse(Buffer.from(body.content, 'base64').toString()));
      return Response.json({ content: { sha: 'fixture' } });
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  });
  const args = {
    dataDir: root,
    statePath: path.join(root, 'state.json'),
    machineId: 'fixture',
    token: 'test-token'
  };
  const skipped = await runAntigravityUsageBridge(args);
  assert.equal(skipped.skipped, true);
  await runAntigravityUsageBridge({ ...args, dryRun: true });
  assert.equal(writes.length, 0);
  await assert.rejects(fs.stat(args.statePath), { code: 'ENOENT' });
  enabled = true;
  await runAntigravityUsageBridge(args);
  await runAntigravityUsageBridge(args);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].lookbackDays, 30);
  assert.equal(writes[0].source, 'timekeeper-antigravity-bridge');
  assert.ok(messages.some((text) => text.includes('bridge unchanged')));
  const payloads = [writes[0], { ...writes[0], machineId: 'mirror' }];
  const importOptions = {
    activeProjectIds: new Set(['example']),
    windowStart: time(-60),
    now: NOW
  };
  const result = importAntigravityInboxRecords({ ...importOptions, payloads });
  assert.equal(result.imported, 2);
  assert.equal(result.unchanged, 2);
  assert.equal(result.entries[0].source, 'antigravity');
  assert.equal(result.entries[0].antigravitySessionId, SESSION);
  assert.equal(result.entries[0].description, 'Antigravity: workspace');
  assert.equal(result.entries[0].elapsedSeconds, 59);
  assert.equal(result.entries[0].duration, 34);
  const subsequent = importAntigravityInboxRecords({
    ...importOptions,
    payloads,
    entries: result.entries
  });
  assert.equal(subsequent.entries.length, 2);
  assert.equal(subsequent.imported, 0);
  assert.equal(normalizeAntigravityIntegration().enabled, false);
  const old = {
    ...result.entries[0],
    id: 'existing-id',
    duration: 23,
    manualFactor: 0.4,
    focusFactor: 0.4,
    antigravityFocusPolicyVersion: 1,
    description: 'Custom entry description',
    notes: 'Keep my note'
  };
  delete old.antigravityModelBreakdown;
  const repair = importAntigravityInboxRecords({
    ...importOptions,
    entries: [old, result.entries[1]],
    payloads
  });
  assert.equal(repair.updated, 1);
  assert.equal(repair.imported, 0);
  assert.equal(repair.entries[0].id, 'existing-id');
  assert.equal(repair.entries[0].duration, 34);
  assert.equal(repair.entries[0].description, 'Custom entry description');
  assert.equal(repair.entries[0].notes, 'Keep my note');
  assert.equal(repair.entries[0].antigravityFocusPolicyVersion, 2);
  assert.equal(repair.entries[0].antigravityModelBreakdown[0].factor, 0.75);
  const stale = importAntigravityInboxRecords({
    ...importOptions,
    entries: repair.entries,
    payloads: [
      {
        source: writes[0].source,
        updatedAt: NOW,
        records: writes[0].records.map((record) => ({
          ...record,
          effectiveSeconds: 23,
          focusPolicyVersion: 1
        }))
      }
    ]
  });
  assert.equal(stale.skipped, 2);
  assert.equal(stale.entries[0].duration, 34);
  const invalid = importAntigravityInboxRecords({
    ...importOptions,
    payloads: [
      {
        source: writes[0].source,
        records: [{ ...writes[0].records[0], effectiveSeconds: 59 }]
      }
    ]
  });
  assert.equal(invalid.imported, 0);
  assert.equal(invalid.skipped, 1);
  const breakdown = computeRollingSourceTotals(result.entries, {
    start: time(-60),
    endExclusive: NOW
  });
  assert.equal(breakdown.antigravity, 39);
  assert.equal(breakdown.you, 0);
  assert.equal(groupTimeEntries(result.entries)[0].source, 'antigravity');
  const rate = computeRollingPersonalHourlyRate(
    result.entries,
    [{ id: 'example', hourlyRate: 100 }],
    { start: time(-60), endExclusive: NOW }
  );
  assert.equal(rate.personalHours, 0);
  assert.ok(rate.totalPaidValue > 0);
});
