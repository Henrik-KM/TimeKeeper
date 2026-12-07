import {
  importAgentInboxRecords,
  normalizeAgentIntegration,
  validateAgentTrackingRecord
} from '../agents/inbox.mjs';

export const ANTIGRAVITY_INBOX_PATH = 'assets/timekeeper-antigravity-inbox';
export const ANTIGRAVITY_FOCUS_POLICY = Object.freeze({
  version: 1,
  focusFactor: 0.4
});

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
  if (!tracking || tracking.duration > tracking.elapsedSeconds) return null;
  return tracking;
}

/** @param {Parameters<typeof importAgentInboxRecords>[2]} options */
export function importAntigravityInboxRecords(options = {}) {
  return importAgentInboxRecords(
    'antigravity',
    validateAntigravityRecord,
    options
  );
}
