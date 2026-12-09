import { loadStoredProfile } from './profile-storage.mjs';

export const PROFILE_KEY = 'timekeeperDataPro';
const STORE = 'profile';

/** @typedef {{ id: string, request: any }} ProfileConflict */
/** @typedef {{ raw: string, version: number, conflicts: ProfileConflict[] }} StoredProfile */

/** @type {Promise<IDBDatabase> | undefined} */
let connection;

export function openProfileDatabase() {
  connection ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open('timekeeper-profile', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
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
 * @template T
 * @param {IDBDatabase} db
 * @param {(stored: StoredProfile | undefined) => { write?: StoredProfile, result: T }} [update]
 * @returns {Promise<T>}
 */
export function profileTransaction(db, update) {
  return new Promise((resolve, reject) => {
    const tx = update
      ? db.transaction(STORE, 'readwrite', { durability: 'strict' })
      : db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const lookup = store.get(PROFILE_KEY);
    let result;
    let failure;
    lookup.onsuccess = () => {
      try {
        if (update) {
          const outcome = update(lookup.result);
          result = outcome.result;
          if (outcome.write) store.put(outcome.write, PROFILE_KEY);
        } else {
          result = lookup.result;
        }
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error);
  });
}

export async function readSavedProfile() {
  const db = await openProfileDatabase();
  /** @type {StoredProfile | undefined} */
  const stored = await profileTransaction(db);
  return stored
    ? JSON.parse(stored.raw)
    : loadStoredProfile(localStorage, PROFILE_KEY);
}
