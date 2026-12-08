import {
  importAgentInboxRecords,
  normalizeAgentIntegration,
  validateAgentTrackingRecord
} from '../agents/inbox.mjs';
import {
  ANTIGRAVITY_FOCUS_POLICY,
  summarizeAntigravityFocus
} from './policy.mjs';

export const ANTIGRAVITY_INBOX_PATH = 'assets/timekeeper-antigravity-inbox';

/** @param {Record<string, any>} value */
export function normalizeAntigravityIntegration(value = {}) {
  return normalizeAgentIntegration(
    value,
    'antigravity',
    ANTIGRAVITY_INBOX_PATH
  );
}

function validateAntigravityRecord(
  record,
  activeProjectIds,
  windowStart,
  now,
  options
) {
  const tracking = validateAgentTrackingRecord(
    record,
    'antigravity',
    'Antigravity',
    activeProjectIds,
    windowStart,
    now,
    options
  );
  if (!tracking || !Array.isArray(record.modelBreakdown)) return null;
  const factors = ANTIGRAVITY_FOCUS_POLICY.modelFactors;
  const models = new Set();
  const breakdown = [];
  for (const row of record.modelBreakdown) {
    if (
      !row ||
      typeof row.model !== 'string' ||
      !Object.hasOwn(factors, row.model) ||
      models.has(row.model) ||
      !Number.isSafeInteger(row.wallMs) ||
      row.wallMs <= 0
    )
      return null;
    models.add(row.model);
    breakdown.push({
      model: row.model,
      wallMs: row.wallMs,
      factor: factors[row.model]
    });
  }
  const totals = summarizeAntigravityFocus(breakdown);
  if (
    totals.wallSeconds !== tracking.elapsedSeconds ||
    totals.effectiveSeconds !== tracking.duration
  )
    return null;
  // Existing imports may have descriptions edited in TimeKeeper.
  if (options.allowHistorical) delete tracking.description;
  return { ...tracking, antigravityModelBreakdown: breakdown };
}

/** @param {Parameters<typeof importAgentInboxRecords>[2]} options */
export function importAntigravityInboxRecords(options = {}) {
  return importAgentInboxRecords('antigravity', validateAntigravityRecord, {
    ...options,
    minimumPolicyVersion: Math.max(
      ANTIGRAVITY_FOCUS_POLICY.version,
      options.minimumPolicyVersion ?? 1
    )
  });
}
