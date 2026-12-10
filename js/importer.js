// قراءة ملفات Excel (.xlsx) و CSV وتحويلها إلى أجهزة بالحقول الموحّدة.
// لا تحتاج أي مكتبة خارجية: ملف xlsx هو أرشيف zip + XML، ونفكّه بـ DecompressionStream.

import { addMonths } from './util.js';

export const STATUSES = ['يعمل', 'لا يعمل', 'خارج الخدمة', 'تحت الصيانة', 'غير محدد'];
export const CATEGORIES = ['أسنان', 'تعقيم', 'مختبر', 'مراقبة ومؤشرات حيوية', 'قياسات جسمية', 'فحص سريري',
  'طوارئ وإنعاش', 'أثاث طبي', 'تصوير تشخيصي', 'تقنية معلومات', 'أخرى'];

/* ---------- توحيد النصوص ---------- */
const AR = s => String(s ?? '').toLowerCase()
  .replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim();
const KEY = s => AR(s).replace(/[\s()_\-\/.:]/g, '');

const isNA = v => {
  const s = String(v ?? '').trim().toUpperCase();
  return s === '' || ['NA', 'N/A', 'N.A', '-', '--', 'NULL', 'NONE', 'غير متوفر', 'لا يوجد', 'لايوجد'].includes(s);
};
const clean = v => (isNA(v) ? '' : String(v).trim().replace(/\s+/g, ' '));
const orNA = v => clean(v) || 'NA';

/* ---------- أسماء الأصناف الموحّدة ---------- */
// القواعد تُفحص بالترتيب؛ أول قاعدة تنطبق على (الاسم العربي | الاسم الإنجليزي) تحسم الاسم الموحّد.
// لإضافة صنف جديد أضف سطرًا هنا (الأخص أولًا).
export const CANON = [
  [/سكر تراكمي|hba1c/, 'جهاز قياس السكر التراكمي', 'HbA1c Analyzer (POC)', 'مختبر'],
  [/قياس السكر|glucometer/, 'جهاز قياس السكر', 'Glucometer', 'مختبر'],
  [/تحليل كيمياء|chemestry|chemistry/, 'جهاز تحليل كيمياء الدم', 'Chemistry Analyzer', 'مختبر'],
  [/تحليل الدم|hematology/, 'جهاز تحليل الدم', 'Hematology Analyzer', 'مختبر'],
  [/طرد مركزي|centrifuge/, 'جهاز طرد مركزي', 'Centrifuge', 'مختبر'],
  [/ميكروسكوب|microscope/, 'ميكروسكوب', 'Microscope', 'مختبر'],
  [/تخطيط قلب الجنين|\bctg\b/, 'جهاز تخطيط قلب الجنين', 'CTG (Fetal Monitor)', 'مراقبة ومؤشرات حيوية'],
  [/تخطيط القلب|\becg\b|\bekg\b/, 'جهاز تخطيط القلب', 'ECG Machine', 'مراقبة ومؤشرات حيوية'],
  [/صدمات|defib/, 'جهاز صدمات القلب', 'Defibrillator', 'طوارئ وإنعاش'],
  [/شفط|suction/, 'جهاز شفط سوائل', 'Suction Machine', 'طوارئ وإنعاش'],
  [/رذاذ|nebuli/, 'جهاز رذاذ (نيبولايزر)', 'Nebulizer', 'طوارئ وإنعاش'],
  [/عربه طوارئ|crash cart/, 'عربة طوارئ', 'Crash Cart', 'طوارئ وإنعاش'],
  [/سرير طوارئ|emergency bed/, 'سرير طوارئ', 'Emergency Bed', 'طوارئ وإنعاش'],
  [/exam\w*\s*bed|سرير فحص/, 'سرير فحص', 'Examination Bed', 'أثاث طبي'],
  [/سرير كهربائي|electric bed/, 'سرير كهربائي', 'Electric Bed', 'أثاث طبي'],
  [/كرسي متحرك|wheel/, 'كرسي متحرك', 'Wheelchair', 'أثاث طبي'],
  [/فحص انف|otoscope/, 'جهاز فحص أنف وأذن وحنجرة جداري', 'Wall-Mounted Otoscope Set', 'فحص سريري'],
  [/مصباح فحص|examination light/, 'مصباح فحص طبي', 'Examination Light', 'فحص سريري'],
  [/لوحه فحص النظر|vision/, 'لوحة فحص النظر', 'Vision Test Chart', 'فحص سريري'],
  [/الحراره|thermometer/, 'جهاز قياس الحرارة', 'Digital Thermometer', 'مراقبة ومؤشرات حيوية'],
  [/ضغط الدم|blood pressure/, 'جهاز قياس ضغط الدم', 'Blood Pressure Monitor', 'مراقبة ومؤشرات حيوية'],
  [/العلامات الحيويه|vital sign/, 'جهاز قياس العلامات الحيوية', 'Vital Signs Monitor', 'مراقبة ومؤشرات حيوية'],
  [/طول مع الوزن|height|hight/, 'ميزان مع قياس الطول', 'Weight & Height Scale', 'قياسات جسمية'],
  [/ميزان اطفال|infant/, 'ميزان أطفال', 'Infant Weighing Scale', 'قياسات جسمية'],
  [/ميزان الكتروني|digital weighing|electric weighing/, 'ميزان إلكتروني', 'Digital Weighing Scale', 'قياسات جسمية'],
  [/ميزان|weigh/, 'ميزان', 'Weighing Scale', 'قياسات جسمية'],
  [/كمبيوتر|computer/, 'جهاز كمبيوتر مكتبي', 'Desktop Computer', 'تقنية معلومات'],
  [/طابعه حراريه|thermal printer/, 'طابعة حرارية', 'Thermal Printer', 'تقنية معلومات'],
  [/حساس استقبال|sensor/, 'حساس أشعة الأسنان', 'Dental X-Ray Sensor', 'أسنان'],
  [/اشعه اسنان|dental x/, 'جهاز أشعة أسنان', 'Dental X-Ray Unit', 'أسنان'],
  [/مظهر اشعه|viewer|veiwer/, 'مظهر أشعة', 'X-Ray Film Viewer', 'تصوير تشخيصي'],
  [/تراساوند|ultrasound/, 'جهاز الموجات فوق الصوتية (ألتراساوند)', 'Ultrasound', 'تصوير تشخيصي'],
  [/تعقيم|autoclave/, 'جهاز تعقيم (أوتوكلاف)', 'Autoclave', 'تعقيم'],
  [/ارزاله|ازاله الجير|scaler/, 'جهاز إزالة الجير', 'Ultrasonic Scaler', 'أسنان'],
  [/معالجه ضوئيه|light cure/, 'جهاز المعالجة الضوئية', 'Light Cure Unit', 'أسنان'],
  [/الاملغم|amalgam/, 'جهاز مزج الأملغم', 'Amalgamator', 'أسنان'],
  [/وحده اسنان|dental chair/, 'وحدة أسنان', 'Dental Chair Unit', 'أسنان'],
];

export function canonicalName(ar, en) {
  const text = AR(ar) + ' | ' + AR(en);
  for (const [re, name, nameEn, category] of CANON) if (re.test(text)) return { name, nameEn, category, known: true };
  return { name: clean(ar), nameEn: clean(en), category: 'أخرى', known: false };
}

const MAKERS = {
  'hp': 'HP', 'seca': 'Seca', 'welchallyn': 'Welch Allyn', 'welch allyn': 'Welch Allyn', 'coviden': 'Covidien',
  'hillrom': 'Hill-Rom', 'fujifilm': 'Fujifilm', 'dr. mach': 'Dr. Match', 'dr.match': 'Dr. Match', 'dr. match': 'Dr. Match',
  'med soource usa': 'Med Source USA', 'hettich zentrifugen': 'Hettich', 'accu-chek': 'Accu-Chek',
};
const normMaker = v => { const c = clean(v); return c ? (MAKERS[c.toLowerCase()] || c) : 'NA'; };
const normModel = v => {
  const c = clean(v);
  if (!c) return 'NA';
  return /^supertemp[.,]?\s*plus$/i.test(c) ? 'SuperTemp Plus' : c;
};

function normStatus(v) {
  const s = AR(v);
  if (!s || isNA(v)) return 'غير محدد';
  if (/لا ?يعمل|معطل/.test(s)) return 'لا يعمل';
  if (/خارج/.test(s)) return 'خارج الخدمة';
  if (/صيانه/.test(s)) return 'تحت الصيانة';
  if (/يعمل/.test(s)) return 'يعمل';
  return 'غير محدد';
}

function normDate(v) {
  const s = String(v ?? '').trim();
  if (!s || isNA(s)) return '';
  if (/^\d{4,6}(\.\d+)?$/.test(s)) {                    // رقم تسلسلي لتاريخ Excel
    const n = Math.floor(Number(s));
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
    return '';
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);   // يوم/شهر/سنة
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}


/* ---------- قراءة الملفات ---------- */
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const delim = [',', ';', '\t'].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const unesc = s => s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, g) => {
  if (g[0] === '#') return String.fromCodePoint(g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[g];
});

function readZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('الملف ليس xlsx صالحًا');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    files[new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen))] = { method, csize, off };
    p += 46 + nlen + xlen + clen;
  }
  return { u8, dv, files };
}

async function zipText(z, name) {
  const f = z.files[name];
  if (!f) return null;
  const nlen = z.dv.getUint16(f.off + 26, true), xlen = z.dv.getUint16(f.off + 28, true);
  const start = f.off + 30 + nlen + xlen;
  const data = z.u8.subarray(start, start + f.csize);
  let raw = data;
  if (f.method === 8) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new TextDecoder('utf-8').decode(raw);
}

const colIdx = letters => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const MAX_COLS = 40;                                    // نتجاهل الأعمدة البعيدة (قوائم منسدلة وغيرها)

async function parseXLSX(buf) {
  const z = readZip(buf);
  const shared = [];
  const sst = await zipText(z, 'xl/sharedStrings.xml');
  if (sst) {
    for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      shared.push(unesc([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
    }
  }
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = await zipText(z, 'xl/workbook.xml'), rels = await zipText(z, 'xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const sid = wb.match(/<sheet\b[^>]*r:id="([^"]+)"/);
    const rel = sid && [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(x => x[0]).find(t => t.includes(`Id="${sid[1]}"`));
    const tg = rel && rel.match(/Target="([^"]+)"/);
    if (tg) sheetPath = tg[1].startsWith('/') ? tg[1].slice(1) : 'xl/' + tg[1].replace(/^\.\//, '');
  }
  const xml = await zipText(z, sheetPath);
  if (!xml) throw new Error('تعذّر العثور على ورقة البيانات');

  const rows = [];
  let auto = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rn = +((rm[1].match(/\br="(\d+)"/) || [])[1] || (auto + 1));
    auto = rn;
    const cells = [];
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = cm[1].match(/\br="([A-Z]+)\d+"/);
      if (!ref) continue;
      const col = colIdx(ref[1]);
      if (col >= MAX_COLS) continue;
      const t = (cm[1].match(/\bt="([^"]+)"/) || [])[1], body = cm[2] || '';
      let v = '';
      if (t === 's') { const m = body.match(/<v>([\s\S]*?)<\/v>/); v = m ? (shared[+m[1]] ?? '') : ''; }
      else if (t === 'inlineStr') v = unesc([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
      else { const m = body.match(/<v>([\s\S]*?)<\/v>/); v = m ? unesc(m[1]) : ''; }
      cells[col] = v;
    }
    rows[rn - 1] = cells;
  }
  return Array.from(rows, r => r || []);
}

export async function readTable(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx')) return parseXLSX(await file.arrayBuffer());
  if (name.endsWith('.csv') || name.endsWith('.txt')) return parseCSV(await file.text());
  throw new Error('الصيغة غير مدعومة. استخدم ملف Excel (.xlsx) أو CSV');
}

/* ---------- ربط الأعمدة ---------- */
// المفتاح = حقل في التطبيق، القيمة = عناوين الأعمدة المقبولة (تُقارن بعد التوحيد).
const COLS = {
  srcNo: ['م', '#'],
  center: ['اسم الموقع', 'المركز الصحي', 'المركز', 'center', 'site'],
  name: ['اسم البند', 'اسم الجهاز', 'اسم الصنف', 'name', 'device'],
  nameEn: ['for english', 'الاسم بالانجليزي', 'english name'],
  category: ['التصنيف', 'category'],
  model: ['الموديل', 'model'],
  manufacturer: ['الشركة الصانعة', 'الشركة المصنعة', 'الشركة', 'manufacturer'],
  serial: ['رقم التسلسل', 'الرقم التسلسلي', 'serial'],
  assetNo: ['رقم الأصل بالوزارة', 'رقم الأصل', 'asset no'],
  tag: ['الباركود', 'رقم الباركود', 'رمز الباركود', 'رمز qr', 'barcode', 'tag'],
  department: ['موجود بالقسم', 'القسم', 'department'],
  status: ['حالة الجهاز', 'status'],
  supplyDate: ['تاريخ التوريد', 'supply date'],
  warrantyYears: ['سنوات الضمان', 'الضمان', 'warranty years'],
  warrantyStart: ['تاريخ بداية الضمان', 'بداية الضمان'],
  warrantyEnd: ['تاريخ نهاية الضمان', 'نهاية الضمان'],
  contract: ['حالة عقد الصيانة', 'عقد الصيانة'],
  lastCal: ['تاريخ آخر معايرة', 'آخر معايرة'],
  calMonths: ['دورة المعايرة', 'دورة المعايرة (أشهر)'],
  notes: ['ملاحظات', 'notes'],
};
const COLS_KEYED = Object.fromEntries(Object.entries(COLS).map(([f, syn]) => [f, syn.map(KEY)]));

function matchField(header, taken) {
  const n = KEY(header);
  if (!n) return null;
  for (const [field, syns] of Object.entries(COLS_KEYED)) {
    if (taken.has(field)) continue;
    if (syns.some(s => n === s || (s.length >= 4 && n.startsWith(s)))) return field;
  }
  return null;
}

// أعمدة ملف التصدير/القالب (نفس العناوين يفهمها الاستيراد).
export const ASSET_CSV_COLUMNS = [
  ['center', 'المركز'], ['department', 'القسم'], ['name', 'اسم البند'], ['nameEn', 'For English'], ['category', 'التصنيف'],
  ['manufacturer', 'الشركة الصانعة'], ['model', 'الموديل'], ['serial', 'رقم التسلسل'], ['assetNo', 'رقم الأصل بالوزارة'],
  ['tag', 'الباركود'], ['status', 'حالة الجهاز'], ['supplyDate', 'تاريخ التوريد'], ['warrantyYears', 'سنوات الضمان'],
  ['warrantyStart', 'تاريخ بداية الضمان'], ['warrantyEnd', 'تاريخ نهاية الضمان'], ['contract', 'حالة عقد الصيانة'],
  ['lastCal', 'تاريخ آخر معايرة'], ['calMonths', 'دورة المعايرة'], ['notes', 'ملاحظات'],
];

/* ---------- تحويل الصفوف إلى أجهزة ---------- */
// يعيد { assets, skipped, unknownNames, centers, error }
export function tableToAssets(table, defaultCenter = '') {
  let hdr = -1, map = {};
  for (let r = 0; r < Math.min(table.length, 10); r++) {
    const taken = new Set(), m = {};
    (table[r] || []).forEach((h, c) => { const f = matchField(h, taken); if (f) { m[c] = f; taken.add(f); } });
    if (taken.has('name')) { hdr = r; map = m; break; }
  }
  if (hdr < 0) return { error: 'لم أجد عمود اسم الجهاز («اسم البند» أو «اسم الجهاز») في أول 10 صفوف.' };

  const assets = [], unknown = new Map();
  let skipped = 0;
  for (let r = hdr + 1; r < table.length; r++) {
    const row = table[r] || [], o = {};
    for (const [c, f] of Object.entries(map)) o[f] = row[c] ?? '';
    if (isNA(o.name) && isNA(o.nameEn)) { skipped++; continue; }
    // سطر عناوين ثانٍ أو مكرر (قيمة الخلية = عنوان عمودها): نتجاوزه
    if (Object.keys(map).some(c => KEY(row[c]) && KEY(row[c]) === KEY(table[hdr][c]))) { skipped++; continue; }
    const canon = canonicalName(o.name, o.nameEn);
    if (!canon.known) unknown.set(canon.name, (unknown.get(canon.name) || 0) + 1);
    const a = {
      center: clean(o.center) || defaultCenter,
      department: clean(o.department),
      name: canon.name, nameEn: canon.nameEn,
      category: CATEGORIES.includes(clean(o.category)) ? clean(o.category) : canon.category,
      manufacturer: normMaker(o.manufacturer), model: normModel(o.model), serial: orNA(o.serial),
      assetNo: clean(o.assetNo), tag: clean(o.tag),
      status: normStatus(o.status),
      supplyDate: normDate(o.supplyDate),
      warrantyYears: /^\d+(\.\d+)?$/.test(clean(o.warrantyYears)) ? clean(o.warrantyYears) : '',
      warrantyStart: normDate(o.warrantyStart), warrantyEnd: normDate(o.warrantyEnd),
      contract: /^(يوجد|نعم|yes|داخل)/i.test(clean(o.contract)) ? 'يوجد' : (clean(o.contract) ? 'لا يوجد' : ''),
      lastCal: normDate(o.lastCal), calMonths: /^\d+$/.test(clean(o.calMonths)) ? clean(o.calMonths) : '',
      nextCal: '', notes: clean(o.notes),
      srcNo: clean(o.srcNo),
    };
    // نص إضافي في عمود العقد (مثل «يوجد مع شركة كذا») يُحفظ في الملاحظات
    const ct = clean(o.contract);
    if (a.contract === 'يوجد' && ct && !/^(يوجد|نعم|yes)$/i.test(ct)) a.notes = [a.notes, 'عقد الصيانة: ' + ct].filter(Boolean).join(' — ');
    if (a.lastCal && a.calMonths) a.nextCal = addMonths(a.lastCal, a.calMonths);
    if (a.warrantyYears && !a.warrantyStart && a.supplyDate) a.warrantyStart = a.supplyDate;
    if (a.warrantyYears && a.warrantyStart && !a.warrantyEnd) a.warrantyEnd = addMonths(a.warrantyStart, Math.round(Number(a.warrantyYears) * 12));
    assets.push(a);
  }
  // باركود مكرر في الملف (مثل كتابة رمز المركز «MMN» فقط لكل الأجهزة) لا يصلح كباركود فريد: يُتجاهل ويُولَّد بدلًا منه
  const tagCount = new Map();
  assets.forEach(a => { if (a.tag) tagCount.set(a.tag, (tagCount.get(a.tag) || 0) + 1); });
  let dupTags = 0;
  assets.forEach(a => { if (a.tag && tagCount.get(a.tag) > 1) { a.tag = ''; dupTags++; } });
  const centers = [...new Set(assets.map(a => a.center).filter(Boolean))];
  return { assets, skipped, unknownNames: [...unknown], centers, dupTags };
}

// مفاتيح تمنع تكرار الاستيراد.
export function dupKeys(a) {
  const k = [];
  if (a.tag) k.push('T|' + a.tag);
  if (a.assetNo) k.push(`A|${a.center}|${a.assetNo}`);
  if (a.srcNo) k.push(`S|${a.center}|${a.srcNo}`);
  if (a.serial && a.serial !== 'NA') k.push(`N|${a.center}|${a.name}|${a.department}|${a.serial}`);
  return k;
}
