// Local storage layer on top of IndexedDB (no servers).
const DB_NAME = 'biomed-toolkit';
const VERSION = 1;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('assets', { keyPath: 'id', autoIncrement: true });
      const logs = d.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
      logs.createIndex('assetId', 'assetId');
      d.createObjectStore('measurements', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const db = {
  all: s => tx(s, 'readonly', o => o.getAll()),
  get: (s, id) => tx(s, 'readonly', o => o.get(id)),
  put: (s, v) => tx(s, 'readwrite', o => o.put(v)),
  del: (s, id) => tx(s, 'readwrite', o => o.delete(id)),
  byIndex: (s, idx, key) => tx(s, 'readonly', o => o.index(idx).getAll(key)),
  clear: s => tx(s, 'readwrite', o => o.clear()),
};

export async function exportAll() {
  return {
    version: VERSION, exportedAt: new Date().toISOString(),
    assets: await db.all('assets'), logs: await db.all('logs'), measurements: await db.all('measurements'),
  };
}

export async function importAll(data) {
  for (const s of ['assets', 'logs', 'measurements']) {
    await db.clear(s);
    for (const row of data[s] || []) await db.put(s, row);
  }
}
