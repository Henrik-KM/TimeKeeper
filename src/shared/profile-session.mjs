import {
  applyProfileChanges,
  profileChanges,
  profileConflictError
} from './profile-changes.mjs';
import {
  openProfileDatabase,
  PROFILE_KEY,
  profileTransaction
} from './profile-database.mjs';
import { loadStoredProfile } from './profile-storage.mjs';
import { uuid } from './id.mjs';

function buildRequest(before, after) {
  const request = {
    changes: profileChanges(before, after),
    baseRevision: Number(before.backupRevision) || 0,
    revision: Number(after.backupRevision) || 0,
    updatedAt: after.updatedAt,
    bump:
      before.backupRevision !== after.backupRevision ||
      before.updatedAt !== after.updatedAt
  };
  if (request.changes.some((change) => change.path[0] === 'entries')) {
    const previousTimers = new Map(
      before.entries
        .filter((entry) => entry.isRunning)
        .map((entry) => [entry.id, String(entry.projectId)])
    );
    const running = after.entries.filter((entry) => entry.isRunning);
    const started = running.filter(
      (entry) => previousTimers.get(entry.id) !== String(entry.projectId)
    );
    if (started.length) {
      return {
        ...request,
        startedProjects: started.map((entry) => String(entry.projectId)),
        runningIds: running.map((entry) => entry.id)
      };
    }
  }
  return request;
}

function applyRequest(value, request) {
  const changed = applyProfileChanges(value, request.changes);
  if (
    request.startedProjects &&
    value.entries.some(
      (entry) =>
        entry.isRunning &&
        request.startedProjects.includes(String(entry.projectId)) &&
        !request.runningIds.includes(entry.id)
    )
  ) {
    throw profileConflictError(
      'A timer for this project was already started in another tab.'
    );
  }
  const revision = Number(value.backupRevision) || 0;
  if (request.bump && (changed || request.baseRevision === revision)) {
    value.backupRevision = Math.max(revision + 1, request.revision || 0);
    value.updatedAt =
      value.updatedAt > request.updatedAt ? value.updatedAt : request.updatedAt;
  }
  return value;
}

function legacyProfile(normalize) {
  const pendingPrefix = PROFILE_KEY + ':pending:';
  const conflictPrefix = PROFILE_KEY + ':conflict:';
  const keys = Object.keys(localStorage).sort();
  const conflicts = keys
    .filter((key) => key.startsWith(conflictPrefix))
    .map((key) => ({
      id: key,
      request: JSON.parse(localStorage.getItem(key))
    }));
  let value = normalize(loadStoredProfile(localStorage, PROFILE_KEY));
  for (const id of keys.filter((key) => key.startsWith(pendingPrefix))) {
    const request = JSON.parse(localStorage.getItem(id));
    if (!request) continue;
    try {
      value = applyRequest(structuredClone(value), request);
    } catch (error) {
      if (error.name !== 'ProfileConflictError') throw error;
      conflicts.push({ id, request });
    }
  }
  return { raw: JSON.stringify(value), version: 1, conflicts };
}

export async function openProfileSession(normalize, notify, offerConflicts) {
  const db = await openProfileDatabase();
  // One transaction installs the canonical profile, even if several tabs open
  // together. The original profile and its journal stay available for recovery.
  let committed = await profileTransaction(db, (stored) => {
    if (stored) return { result: stored };
    const migrated = legacyProfile(normalize);
    return { write: migrated, result: migrated };
  });
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel(PROFILE_KEY + ':changes')
      : null;
  let submitted = committed.raw;
  let pending = 0;
  let generation = 0;
  let sequence = 0;
  let changedListener = () => {};
  let displayedConflicts = '';

  function report(error) {
    notify(error?.message || 'TimeKeeper could not read the saved profile.');
  }

  function reportConflicts({ conflicts }) {
    const signature = conflicts.map(({ id }) => id).join(',');
    if (signature === displayedConflicts) return;
    displayedConflicts = signature;
    if (!conflicts.length) return;
    const ids = new Set(conflicts.map(({ id }) => id));
    offerConflicts(
      conflicts.map(({ request }) => request),
      async () => {
        try {
          await profileTransaction(db, (stored) => ({
            write: {
              ...stored,
              conflicts: stored.conflicts.filter(({ id }) => !ids.has(id))
            },
            result: undefined
          }));
          displayedConflicts = '';
          channel?.postMessage('saved');
        } catch (error) {
          report(error);
        }
      }
    );
  }

  function save(value, { requireCurrent = false } = {}) {
    const before = submitted;
    const raw = JSON.stringify(value);
    submitted = raw;
    sequence++;
    pending++;
    return profileTransaction(db, (stored) => {
      let nextRaw = raw;
      let error;
      let conflicts = stored.conflicts;
      const rebased = before !== stored.raw;
      if (rebased && requireCurrent) {
        error = profileConflictError(
          'Another tab changed this profile. This undo has expired.'
        );
        nextRaw = stored.raw;
      } else if (rebased) {
        const request = buildRequest(JSON.parse(before), JSON.parse(raw));
        try {
          nextRaw = JSON.stringify(
            applyRequest(JSON.parse(stored.raw), request)
          );
        } catch (conflict) {
          if (conflict.name !== 'ProfileConflictError') throw conflict;
          error = conflict;
          conflicts = [...conflicts, { id: uuid(), request }];
          nextRaw = stored.raw;
        }
      }
      const changed = nextRaw !== stored.raw || conflicts !== stored.conflicts;
      const next = changed
        ? { raw: nextRaw, version: stored.version + 1, conflicts }
        : stored;
      return {
        write: changed ? next : undefined,
        result: { stored: next, changed, rebased, error }
      };
    }).then(
      (result) => {
        pending--;
        committed = result.stored;
        if (result.rebased) generation++;
        if (result.changed) channel?.postMessage('saved');
        reportConflicts(committed);
        if (!pending) submitted = committed.raw;
        if (result.error) throw result.error;
        return !pending && committed.raw !== raw
          ? JSON.parse(committed.raw)
          : null;
      },
      (error) => {
        pending--;
        if (!pending) submitted = committed.raw;
        throw error;
      }
    );
  }

  async function refresh(force = false) {
    const observed = sequence;
    const stored = await profileTransaction(db);
    if (pending || observed !== sequence || stored.version < committed.version)
      return null;
    reportConflicts(stored);
    committed = stored;
    const changed = stored.raw !== submitted;
    if (changed) generation++;
    submitted = stored.raw;
    return changed || force ? JSON.parse(stored.raw) : null;
  }

  if (channel) channel.onmessage = () => changedListener();
  reportConflicts(committed);
  return {
    initial: normalize(JSON.parse(committed.raw)),
    session: {
      onChange(listener) {
        changedListener = listener;
      },
      get generation() {
        return generation;
      },
      get savedRaw() {
        return committed.raw;
      },
      save,
      refresh
    }
  };
}
