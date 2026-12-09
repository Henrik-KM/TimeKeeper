import {
  applyProfileChanges,
  profileChanges,
  profileConflictError
} from './profile-changes.mjs';
import { loadStoredProfile } from './profile-storage.mjs';
import { uuid } from './id.mjs';

const databaseModule = './profile-database.mjs?v=2';
/** @type {typeof import('./profile-database.mjs')} */
const {
  openProfileDatabase,
  PROFILE_KEY,
  profileTransaction,
  restoreProfile,
  sameProfile,
  snapshotProfile
} = await import(databaseModule);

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
  return { snapshot: snapshotProfile(value), version: 1, conflicts };
}

export async function openProfileSession(normalize, notify, offerConflicts) {
  const db = await openProfileDatabase(() =>
    notify('Close other TimeKeeper tabs to finish upgrading storage.')
  );
  // The compressed blocks and their header replace the old snapshot in
  // one transaction, so an interrupted upgrade can safely retry.
  let { stored: committed } = await profileTransaction(db, (stored) => {
    if (stored?.header) return {};
    if (!stored) return { write: legacyProfile(normalize) };
    return { write: { ...stored, version: stored.version + 1 } };
  });
  const cached = () => committed;
  const channel =
    typeof BroadcastChannel === 'function'
      ? new BroadcastChannel(PROFILE_KEY + ':changes')
      : null;
  let submitted = committed.snapshot;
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
          await profileTransaction(
            db,
            (stored) => ({
              write: {
                ...stored,
                version: stored.version + 1,
                conflicts: stored.conflicts.filter(({ id }) => !ids.has(id))
              }
            }),
            cached
          );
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
    const target = snapshotProfile(value);
    submitted = target;
    sequence++;
    pending++;
    return profileTransaction(
      db,
      (stored) => {
        let snapshot = target;
        let error;
        let conflicts = stored.conflicts;
        const rebased = !sameProfile(before, stored.snapshot);
        if (rebased && requireCurrent) {
          error = profileConflictError(
            'Another tab changed this profile. This undo has expired.'
          );
          snapshot = stored.snapshot;
        } else if (rebased) {
          const request = buildRequest(
            restoreProfile(before),
            restoreProfile(target)
          );
          try {
            snapshot = snapshotProfile(
              applyRequest(restoreProfile(stored.snapshot), request)
            );
          } catch (conflict) {
            if (conflict.name !== 'ProfileConflictError') throw conflict;
            error = conflict;
            conflicts = [...conflicts, { id: uuid(), request }];
            snapshot = stored.snapshot;
          }
        }
        const changed =
          !sameProfile(snapshot, stored.snapshot) ||
          conflicts !== stored.conflicts;
        return {
          write: changed
            ? { snapshot, version: stored.version + 1, conflicts }
            : undefined,
          result: { changed, rebased, error }
        };
      },
      cached
    ).then(
      ({ stored, result }) => {
        pending--;
        committed = stored;
        if (result.rebased) generation++;
        if (result.changed) channel?.postMessage('saved');
        reportConflicts(committed);
        if (!pending) submitted = committed.snapshot;
        if (result.error) throw result.error;
        return !pending && !sameProfile(committed.snapshot, target)
          ? restoreProfile(committed.snapshot)
          : null;
      },
      (error) => {
        pending--;
        if (!pending) submitted = committed.snapshot;
        throw error;
      }
    );
  }

  async function refresh(force = false) {
    const observed = sequence;
    const { stored } = await profileTransaction(db, undefined, cached);
    if (pending || observed !== sequence || stored.version < committed.version)
      return null;
    reportConflicts(stored);
    committed = stored;
    const changed = !sameProfile(stored.snapshot, submitted);
    if (changed) generation++;
    submitted = stored.snapshot;
    return changed || force ? restoreProfile(stored.snapshot) : null;
  }

  if (channel) channel.onmessage = () => changedListener();
  reportConflicts(committed);
  return {
    initial: normalize(restoreProfile(committed.snapshot)),
    session: {
      onChange(listener) {
        changedListener = listener;
      },
      get generation() {
        return generation;
      },
      get savedBytes() {
        const { body, blocks } = committed.header;
        return blocks.reduce(
          (total, block) => total + block.bytes,
          body.byteLength
        );
      },
      save,
      refresh
    }
  };
}
