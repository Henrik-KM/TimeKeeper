import {
  importAgentInboxRecords,
  nonNegativeInteger,
  normalizeAgentIntegration,
  validateAgentTrackingRecord
} from '../agents/inbox.mjs';

export const CLAUDE_INBOX_PATH = 'assets/timekeeper-claude-inbox';

/** @param {Record<string, any>} value */
export function normalizeClaudeIntegration(value = {}) {
  return normalizeAgentIntegration(value, 'claude', CLAUDE_INBOX_PATH);
}

export function validateClaudeRecord(
  record,
  activeProjectIds,
  windowStart,
  now = new Date(),
  { allowHistorical = false } = {}
) {
  const tracking = validateAgentTrackingRecord(
    record,
    'claude',
    'Claude',
    activeProjectIds,
    windowStart,
    now,
    { allowHistorical }
  );
  if (!tracking) return null;
  const delegatedCount = nonNegativeInteger(record.delegatedSessionCount);
  if (delegatedCount === null) return null;
  const breakdown = Array.isArray(record.modelBreakdown)
    ? record.modelBreakdown
    : [];
  if (
    !breakdown.length ||
    breakdown.length > 20 ||
    breakdown.some(
      (row) =>
        !row ||
        !['parent', 'subagent'].includes(row.role) ||
        !['fable', 'opus', 'sonnet', 'haiku', 'unknown'].includes(row.model) ||
        nonNegativeInteger(row.wallSeconds) === null ||
        nonNegativeInteger(row.effectiveSeconds) === null ||
        !Number.isFinite(Number(row.factor)) ||
        !Number.isFinite(Number(row.creditedFactor))
    )
  )
    return null;
  return {
    ...tracking,
    claudeModelBreakdown: breakdown.map((row) => ({
      role: row.role,
      model: row.model,
      factor: Number(row.factor),
      creditMultiplier: Number(row.creditMultiplier) || 0,
      creditedFactor: Number(row.creditedFactor),
      wallSeconds: row.wallSeconds,
      effectiveSeconds: row.effectiveSeconds
    })),
    claudeDelegatedSessionCount: delegatedCount
  };
}

/** @param {Parameters<typeof importAgentInboxRecords>[2]} options */
export function importClaudeInboxRecords(options = {}) {
  return importAgentInboxRecords('claude', validateClaudeRecord, options);
}
