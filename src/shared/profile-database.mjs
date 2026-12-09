import { loadStoredProfile } from './profile-storage.mjs';
const codecModule = './vendor/lz-string.mjs?v=2';
/** @type {typeof import('./vendor/lz-string.mjs')} */
const { compressToUint8Array, decompressFromUint8Array } = await import(
  codecModule
);

export const PROFILE_KEY = 'timekeeperDataPro';
const PROFILE_STORE = 'profile';
const ENTRY_STORE = 'entry-blocks';
const ENTRIES_PER_BLOCK = 128;

/** @typedef {{ id: string, request: any }} ProfileConflict */
/** @typedef {{ body: string, blocks: string[], backupRevision: any, updatedAt: any }} ProfileSnapshot */
/** @typedef {{ bytes: number, version: number }} BlockLocation */
/** @typedef {{ body: Uint8Array, blocks: BlockLocation[], version: number, conflicts: ProfileConflict[], backupRevision: any, updatedAt: any }} ProfileHeader */
/** @typedef {{ snapshot: ProfileSnapshot, version: number, conflicts: ProfileConflict[], header?: ProfileHeader }} StoredProfile */

/** @param {any} value @returns {ProfileSnapshot} */
export function snapshotProfile(value) {
  const { entries = [], backupRevision, updatedAt, ...body } = value;
  const blocks = [];
  for (let index = 0; index < entries.length; index += ENTRIES_PER_BLOCK) {
    blocks.push(
      JSON.stringify(entries.slice(index, index + ENTRIES_PER_BLOCK))
    );
  }
  return { body: JSON.stringify(body), blocks, backupRevision, updatedAt };
}

/** @param {ProfileSnapshot} snapshot */
export function restoreProfile(snapshot) {
  const value = JSON.parse(snapshot.body);
  value.entries = snapshot.blocks.flatMap((block) => JSON.parse(block));
  if (snapshot.backupRevision !== undefined)
    value.backupRevision = snapshot.backupRevision;
  if (snapshot.updatedAt !== undefined) value.updatedAt = snapshot.updatedAt;
  return value;
}

/** @param {ProfileSnapshot} first @param {ProfileSnapshot} second */
export function sameProfile(first, second) {
  return (
    first === second ||
    (first.body === second.body &&
      first.backupRevision === second.backupRevision &&
      first.updatedAt === second.updatedAt &&
      first.blocks.length === second.blocks.length &&
      first.blocks.every((block, index) => block === second.blocks[index]))
  );
}

/** @type {Promise<IDBDatabase> | undefined} */
let connection;

export function openProfileDatabase(onBlocked = () => {}) {
  connection ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open('timekeeper-profile', 2);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(PROFILE_STORE))
        db.createObjectStore(PROFILE_STORE);
      db.createObjectStore(ENTRY_STORE);
    };
    opening.onblocked = onBlocked;
    opening.onerror = () => {
      connection = undefined;
      reject(opening.error);
    };
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      db.onclose = () => {
        connection = undefined;
      };
      resolve(db);
    };
  });
  return connection;
}

/**
 * @param {Uint8Array} payload
 * @param {number} [bytes]
 * @returns {string}
 */
function decompress(payload, bytes) {
  if (!payload || (bytes !== undefined && payload.byteLength !== bytes))
    throw new Error('Part of the saved TimeKeeper profile is missing.');
  const raw = decompressFromUint8Array(payload);
  if (!raw) throw new Error('Saved TimeKeeper data could not be decoded.');
  return raw;
}

/**
 * @param {IDBTransaction} tx
 * @param {StoredProfile | undefined} previous
 * @param {StoredProfile} next
 */
function writeProfile(tx, previous, next) {
  const { snapshot, version, conflicts } = next;
  const entries = tx.objectStore(ENTRY_STORE);
  const oldBlocks = previous?.header?.blocks ?? [];
  const blocks = snapshot.blocks.map((block, index) => {
    const prior = oldBlocks[index];
    if (prior && block === previous.snapshot.blocks[index]) return prior;
    const compressed = compressToUint8Array(block);
    entries.put(compressed, index);
    return { bytes: compressed.byteLength, version };
  });
  for (let index = blocks.length; index < oldBlocks.length; index++) {
    entries.delete(index);
  }
  const header = {
    body:
      previous?.header && snapshot.body === previous.snapshot.body
        ? previous.header.body
        : compressToUint8Array(snapshot.body),
    blocks,
    backupRevision: snapshot.backupRevision,
    updatedAt: snapshot.updatedAt,
    version,
    conflicts
  };
  tx.objectStore(PROFILE_STORE).put(header, PROFILE_KEY);
  return { snapshot, version, conflicts, header };
}

/**
 * @template T
 * @param {IDBDatabase} db
 * @param {(stored: StoredProfile | undefined) => { write?: StoredProfile, result?: T }} [update]
 * @param {() => StoredProfile | undefined} [getCached]
 * @returns {Promise<{ stored: StoredProfile | undefined, result: T | undefined }>}
 */
export function profileTransaction(db, update, getCached) {
  return new Promise((resolve, reject) => {
    const stores = [PROFILE_STORE, ENTRY_STORE];
    const tx = update
      ? db.transaction(stores, 'readwrite', { durability: 'strict' })
      : db.transaction(stores, 'readonly');
    const lookup = tx.objectStore(PROFILE_STORE).get(PROFILE_KEY);

    /** @type {StoredProfile | undefined} */
    let stored;
    /** @type {T | undefined} */
    let result;
    let failure;

    function run(action) {
      try {
        action();
      } catch (error) {
        failure = error;
        tx.abort();
      }
    }

    /** @param {StoredProfile | undefined} current */
    function finish(current) {
      const outcome = update?.(current);
      result = outcome?.result;
      stored = outcome?.write
        ? writeProfile(tx, current, outcome.write)
        : current;
    }

    lookup.onsuccess = () =>
      run(() => {
        const record = lookup.result;
        if (!record) return finish(undefined);
        if (typeof record.raw === 'string') {
          return finish({
            snapshot: snapshotProfile(JSON.parse(record.raw)),
            version: record.version,
            conflicts: record.conflicts
          });
        }

        /** @type {ProfileHeader} */
        const header = record;
        const cached = getCached?.();
        if (cached?.header && header.version === cached.version) {
          // The transaction's header is authoritative; the matching in-memory
          // snapshot lets a local timer save skip reading the history store.
          return finish(cached);
        }

        /** @param {string[]} blocks */
        function finishBlocks(blocks) {
          finish({
            snapshot: {
              body: decompress(header.body),
              blocks,
              backupRevision: header.backupRevision,
              updatedAt: header.updatedAt
            },
            version: header.version,
            conflicts: header.conflicts,
            header
          });
        }

        const entries = tx.objectStore(ENTRY_STORE);
        if (!cached?.header) {
          const all = entries.getAll();
          all.onsuccess = () =>
            run(() => {
              if (all.result.length !== header.blocks.length)
                throw new Error(
                  'Part of the saved TimeKeeper history is missing.'
                );
              finishBlocks(
                all.result.map((block, index) =>
                  decompress(block, header.blocks[index].bytes)
                )
              );
            });
          return;
        }

        // A tab that already has the profile only needs blocks another tab
        // changed since its last read.
        const blocks = cached.snapshot.blocks.slice(0, header.blocks.length);
        const changed = header.blocks
          .map(({ version }, index) =>
            version === cached.header.blocks[index]?.version ? -1 : index
          )
          .filter((index) => index >= 0);
        let remaining = changed.length;
        if (!remaining) return finishBlocks(blocks);
        for (const index of changed) {
          const request = entries.get(index);
          request.onsuccess = () =>
            run(() => {
              blocks[index] = decompress(
                request.result,
                header.blocks[index].bytes
              );
              if (--remaining === 0) finishBlocks(blocks);
            });
        }
      });
    tx.oncomplete = () => resolve({ stored, result });
    tx.onabort = () => reject(failure || tx.error);
  });
}

export async function readSavedProfile() {
  const db = await openProfileDatabase();
  const { stored } = await profileTransaction(db);
  return stored
    ? restoreProfile(stored.snapshot)
    : loadStoredProfile(localStorage, PROFILE_KEY);
}
