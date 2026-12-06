import type { Session } from "./api";

let database: Promise<IDBDatabase> | undefined;

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const open = () => {
  const request = indexedDB.open("mattress", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("cache");
  return done(request);
};

const store = async (mode: IDBTransactionMode) =>
  (await (database ??= open())).transaction("cache", mode).objectStore("cache");

export const readCache = async <T>(key: IDBValidKey) =>
  (await done((await store("readonly")).get(key))) as T | undefined;

export const writeCache = async (key: IDBValidKey, value: unknown) => {
  await done((await store("readwrite")).put(value, key));
};

export const readCacheEntries = async <T>(prefix: string[]) => {
  const cache = await store("readonly");
  const range = IDBKeyRange.bound(prefix, [...prefix, []]);
  const [keys, values] = await Promise.all([done(cache.getAllKeys(range)), done(cache.getAll(range))]);
  return keys.map((key, index): [string, T] => [(key as string[])[prefix.length]!, values[index] as T]);
};

const commit = async (write: (cache: IDBObjectStore) => void) => {
  const cache = await store("readwrite");
  try {
    write(cache);
  } catch (error) {
    cache.transaction.abort();
    throw error;
  }
  await new Promise((resolve, reject) => {
    cache.transaction.oncomplete = resolve;
    cache.transaction.onabort = () => reject(cache.transaction.error);
  });
};

export const updateCache = (entries: [IDBValidKey, unknown][]) =>
  commit((cache) => {
    for (const [key, value] of entries) {
      if (value === undefined) cache.delete(key);
      else cache.put(value, key);
    }
  });

export const migrateCache = (from: IDBValidKey, entries: [IDBValidKey, unknown][]) =>
  commit((cache) => {
    cache.delete(from);
    for (const [key, value] of entries.filter(([, value]) => value !== undefined)) {
      const request = cache.add(value, key);
      request.onerror = (event) => {
        if (request.error?.name === "ConstraintError") event.preventDefault();
      };
    }
  });

export const clearCache = async () => {
  await done((await store("readwrite")).clear());
};

export const cryptoStoreName = (session: Session) => `mattress:${session.userId}:${session.deviceId}`;

export const clearCryptoStore = (session: Session) =>
  Promise.all(
    ["", "-meta"].map((suffix) =>
      done(indexedDB.deleteDatabase(`${cryptoStoreName(session)}::matrix-sdk-crypto${suffix}`)),
    ),
  );
