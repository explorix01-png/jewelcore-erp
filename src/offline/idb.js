// Minimal promise wrapper around IndexedDB (no dependency).
// Stores:
//   records  {k: "tenant|Entity|id", te: "tenant|Entity", data}   – local copy of server records
//   kv       {k, v, at}                                           – cached function/auth responses, metadata
//   queue    {seq, ...}                                           – writes waiting to be sent (see queue.js)
const DB_NAME = "jewelx-offline";
const DB_VERSION = 1;

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("records")) {
        db.createObjectStore("records", { keyPath: "k" }).createIndex("te", "te");
      }
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "k" });
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "seq", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** Runs fn(store) in one transaction and resolves when the transaction commits. */
export async function tx(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    let result;
    Promise.resolve(fn(t.objectStore(storeName))).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
  });
}

export const get = (store, key) => tx(store, "readonly", (s) => done(s.get(key)));
export const put = (store, value) => tx(store, "readwrite", (s) => done(s.put(value)));
export const del = (store, key) => tx(store, "readwrite", (s) => done(s.delete(key)));
export const getAll = (store) => tx(store, "readonly", (s) => done(s.getAll()));
export const getAllByIndex = (store, index, value) => tx(store, "readonly", (s) => done(s.index(index).getAll(value)));

/** Deletes the whole offline database (used on logout). */
export async function wipe() {
  if (dbPromise) {
    try { (await dbPromise).close(); } catch { /* already closed */ }
    dbPromise = null;
  }
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

export { done };
