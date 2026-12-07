import { uuid } from '../../shared/id.mjs';

/** @param {Record<string, any>} value */
export function normalizeAgentIntegration(value = {}, source, inboxPath) {
  const input = value && typeof value === 'object' ? value : {};
  return {
    enabled: input.enabled === true,
    inboxPath,
    retractedRecordIds: normalizeRecordIds(input.retractedRecordIds, source),
    lastImportAt:
      typeof input.lastImportAt === 'string' ? input.lastImportAt : null,
    lastImportSummary:
      input.lastImportSummary && typeof input.lastImportSummary === 'object'
        ? input.lastImportSummary
        : null
  };
}

function isRecordId(id, source) {
  return (
    id.startsWith(source + ':') &&
    /^[0-9a-f]{32}$/.test(id.slice(source.length + 1))
  );
}

function normalizeRecordIds(ids, source) {
  return [
    ...new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => String(id || '').trim())
        .filter((id) => isRecordId(id, source))
    )
  ];
}

function validTimestamp(value) {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? null : date;
}

export function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && Number.isInteger(number)
    ? number
    : null;
}

export function validateAgentTrackingRecord(
  record,
  source,
  label,
  activeProjectIds,
  windowStart,
  now,
  { allowHistorical = false } = {}
) {
  if (!record || typeof record !== 'object') return null;
  const externalId = String(record.id || '');
  const projectId = String(record.timekeeperProjectId || '');
  const sessionId = String(record.sessionId || '');
  const start = validTimestamp(record.startTime);
  const end = validTimestamp(record.endTime);
  const elapsedSeconds = nonNegativeInteger(record.wallSeconds);
  const duration = nonNegativeInteger(record.effectiveSeconds);
  if (
    !isRecordId(externalId, source) ||
    !/^[a-zA-Z0-9_-]{8,80}$/.test(sessionId) ||
    !activeProjectIds.has(projectId) ||
    !start ||
    !end ||
    end <= start ||
    (!allowHistorical && start < windowStart) ||
    start > now ||
    end > now ||
    elapsedSeconds === null ||
    elapsedSeconds <= 0 ||
    elapsedSeconds > (end.getTime() - start.getTime()) / 1000 ||
    duration === null ||
    duration <= 0
  )
    return null;
  const repoName = String(record.repoName || '').trim();
  const safeRepoName = /^[\p{L}\p{N}_. -]{1,80}$/u.test(repoName)
    ? repoName
    : '';
  const focusFactor = duration / elapsedSeconds;
  return {
    externalId,
    projectId,
    [source + 'SessionId']: sessionId,
    description: safeRepoName ? label + ': ' + safeRepoName : label + ' work',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    elapsedSeconds,
    duration,
    focusFactor,
    manualFactor: focusFactor,
    [source + 'FocusPolicyVersion']: Math.max(
      1,
      Math.floor(Number(record.focusPolicyVersion) || 1)
    )
  };
}

/** @param {string} source
 * @param {(record: any, activeProjectIds: Set<string>, windowStart: Date, now: Date, options: {allowHistorical: boolean}) => Record<string, any> | null} validateRecord
 * @param {{ entries?: any[], payloads?: any[], retractedExternalIds?: string[], minimumPolicyVersion?: number, activeProjectIds?: Set<string>, windowStart?: Date, now?: Date, createId?: () => string }} options
 */
export function importAgentInboxRecords(
  source,
  validateRecord,
  {
    entries = [],
    payloads = [],
    retractedExternalIds = [],
    minimumPolicyVersion = 1,
    activeProjectIds = new Set(),
    windowStart,
    now = new Date(),
    createId = uuid
  } = {}
) {
  const policyKey = source + 'FocusPolicyVersion';
  const updatedAtKey = source + 'RecordUpdatedAt';
  const validPayloads = payloads.filter(
    (payload) =>
      payload?.source === 'timekeeper-' + source + '-bridge' &&
      Array.isArray(payload.records)
  );
  const retractedIds = new Set(
    normalizeRecordIds(
      [
        ...retractedExternalIds,
        ...validPayloads.flatMap((payload) =>
          Number(payload.focusPolicyVersion) >= 2 &&
          Array.isArray(payload.retractedExternalIds)
            ? payload.retractedExternalIds
            : []
        )
      ],
      source
    )
  );
  const next = [];
  const removed = [];
  const existingById = new Map();
  for (const entry of entries) {
    if (entry.source === source && retractedIds.has(entry.externalId)) {
      removed.push(entry);
      continue;
    }
    next.push(entry);
    if (entry.source === source && !existingById.has(entry.externalId)) {
      existingById.set(entry.externalId, entry);
    }
  }
  const reconciled = entries.length - next.length;
  let imported = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = payloads.length - validPayloads.length;
  const candidates = validPayloads
    .flatMap((payload) =>
      payload.records.map((raw) => ({
        raw,
        updatedAt: validTimestamp(payload.updatedAt)?.toISOString() || null
      }))
    )
    .sort(
      (left, right) =>
        (Number(left.raw?.focusPolicyVersion) || 1) -
          (Number(right.raw?.focusPolicyVersion) || 1) ||
        Date.parse(left.updatedAt || '1970-01-01') -
          Date.parse(right.updatedAt || '1970-01-01')
    );
  for (const { raw, updatedAt } of candidates) {
    const existing = existingById.get(raw?.id);
    if (
      (Number(raw?.focusPolicyVersion) || 1) < minimumPolicyVersion ||
      retractedIds.has(raw?.id) ||
      (raw?.repairOnly && !existing)
    ) {
      skipped += 1;
      continue;
    }
    const normalized = validateRecord(raw, activeProjectIds, windowStart, now, {
      allowHistorical: Boolean(existing)
    });
    if (!normalized) {
      skipped += 1;
      continue;
    }
    if (updatedAt) normalized[updatedAtKey] = updatedAt;
    if (existing) {
      const oldVersion = Number(existing[policyKey]) || 1;
      if (
        normalized[policyKey] < oldVersion ||
        (normalized[policyKey] === oldVersion &&
          Date.parse(existing[updatedAtKey] || '') >
            Date.parse(updatedAt || '1970-01-01'))
      ) {
        skipped += 1;
        continue;
      }
      const changed = Object.entries(normalized).some(
        ([key, value]) =>
          JSON.stringify(existing[key] ?? null) !==
          JSON.stringify(value ?? null)
      );
      if (changed) {
        Object.assign(existing, normalized);
        updated += 1;
      } else {
        unchanged += 1;
      }
    } else {
      const entry = {
        id: createId(),
        source,
        isRunning: false,
        createdAt: now.toISOString(),
        ...normalized
      };
      next.push(entry);
      existingById.set(normalized.externalId, entry);
      imported += 1;
    }
  }
  return {
    entries: next,
    removed,
    imported,
    updated,
    unchanged,
    skipped,
    reconciled,
    retractedExternalIds: [...retractedIds]
  };
}
