// Local storage layer on top of IndexedDB (no servers).
const DB_NAME = 'biomed-toolkit';
const VERSION = 1;
const STORES = ['assets', 'logs', 'measurements'];
// إعدادات الجهاز المحفوظة في localStorage؛ تُضمَّن في النسخة الاحتياطية
// حتى ينتقل المركز ببياناته وإعداداته معاً عند تغيير الرابط أو الجهاز.
export const SETTINGS_KEYS = ['mailCfg', 'centerCodes', 'tech', 'reqDraft', 'reqHistory'];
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
  // كل تعديل على جهاز يختمه بوقت التحديث، ليُعرف الأحدث عند دمج النسخ.
  put: (s, v) => tx(s, 'readwrite', o => o.put(s === 'assets' ? { ...v, updatedAt: new Date().toISOString() } : v)),
  // كتابة دون ختم وقت جديد: للدمج والاستعادة، حيث يبقى وقت السجل الأصلي.
  putRaw: (s, v) => tx(s, 'readwrite', o => o.put(v)),
  del: (s, id) => tx(s, 'readwrite', o => o.delete(id)),
  byIndex: (s, idx, key) => tx(s, 'readonly', o => o.index(idx).getAll(key)),
  clear: s => tx(s, 'readwrite', o => o.clear()),
};

function readSettings() {
  const settings = {};
  for (const k of SETTINGS_KEYS) {
    const v = localStorage.getItem(k);
    if (v !== null) settings[k] = v;
  }
  return settings;
}

export async function exportAll() {
  return {
    version: VERSION, exportedAt: new Date().toISOString(),
    assets: await db.all('assets'), logs: await db.all('logs'), measurements: await db.all('measurements'),
    settings: readSettings(),
  };
}

// التحقق الكامل من النسخة قبل لمس أي بيانات حالية.
// يرمي خطأ برسالة عربية واضحة عند أول خلل، ويعيد النسخة كما هي عند السلامة.
export function validateBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('الملف ليس نسخة احتياطية من هذا البرنامج.');
  for (const s of STORES) {
    if (!Array.isArray(data[s]))
      throw new Error('النسخة ناقصة: لا يوجد قسم «' + s + '». لم تُمسّ بياناتك الحالية.');
    const ids = new Set();
    for (const row of data[s]) {
      if (!row || typeof row !== 'object' || Array.isArray(row))
        throw new Error('النسخة تالفة: سجل غير صالح في قسم «' + s + '». لم تُمسّ بياناتك الحالية.');
      if (row.id !== undefined) {
        if (ids.has(row.id))
          throw new Error('النسخة تالفة: رقم مكرر في قسم «' + s + '». لم تُمسّ بياناتك الحالية.');
        ids.add(row.id);
      }
    }
  }
  if (data.settings !== undefined &&
      (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)))
    throw new Error('النسخة تالفة: قسم الإعدادات غير صالح. لم تُمسّ بياناتك الحالية.');
  return data;
}

// هل السجل الوارد أحدث من الموجود؟ بلا وقت تحديث نرجع لوقت تصدير النسخة،
// وإن غاب الوقتان معاً نعتبر الوارد أحدث (سلوك الدمج القديم) حتى لا يتوقف الدمج.
export function incomingIsNewer(existing, incoming, exportedAt) {
  const oldT = Date.parse(existing?.updatedAt || '') || 0;
  const newT = Date.parse(incoming?.updatedAt || exportedAt || '') || 0;
  if (!oldT || !newT) return true;
  return newT >= oldT;
}

// استعادة آمنة: تحقق كامل أولاً، ثم استبدال الأقسام الثلاثة في معاملة
// واحدة (إما تنجح كلها أو لا يتغير شيء)، والإعدادات أخيراً بعد النجاح.
// نسخة قديمة بلا إعدادات لا تمس إعدادات الجهاز الحالية.
export async function importAll(data) {
  validateBackup(data);
  const database = await open();
  await new Promise((resolve, reject) => {
    const t = database.transaction(STORES, 'readwrite');
    for (const s of STORES) {
      const store = t.objectStore(s);
      store.clear();
      for (const row of data[s]) store.put(row);
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('أُلغيت الاستعادة ولم تتغير بياناتك.'));
  });
  if (data.settings) {
    for (const k of SETTINGS_KEYS) {
      if (typeof data.settings[k] === 'string') localStorage.setItem(k, data.settings[k]);
    }
  }
}
