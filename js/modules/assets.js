// وحدة الأجهزة: مراكز متعددة، أقسام، ضمان، حالة الجهاز، باركود، استيراد Excel/CSV، صيانة ومعايرة وفحص كهربائي.
import { db, exportAll, importAll, validateBackup, incomingIsNewer } from '../db.js';
import { h, toast, today, addMonths, daysUntil, downloadJSON } from '../util.js';
import { money, LOG_TYPES, SAFETY_LIMITS, typeLabel, openWOMap, woIcon, woBadge, logCard, homeBar, renderLogForm, renderWOForm, renderTransferForm, renderDecomForm } from '../events.js';
import { downloadXLSX } from '../xlsx.js';
import { renderMailSettings, needsReminder, renameMailCenter } from '../mail.js';
import { STATUSES, CATEGORIES, CANON, canonicalName, readTable, tableToAssets, dupKeys, ASSET_CSV_COLUMNS } from '../importer.js';

export { SAFETY_LIMITS };
const DECOM = 'مكهّن';           // حالة الجهاز بعد التكهين (يُخفى من القائمة افتراضيًا)
const WO_FILTER = '__wo';        // قيمة فلتر «بلاغات مفتوحة»
const REMIND_FILTER = '__remind';   // بلاغات تحتاج تذكيرًا بالإيميل

const PAGE = 60;
const ui = { center: '', dept: '', status: '', category: '', q: '', limit: PAGE };   // يبقى الفلتر عند الرجوع للقائمة

/* ---------- أدوات مساعدة ---------- */
const statusCls = s => ({ 'يعمل': 'ok', 'لا يعمل': 'bad', 'خارج الخدمة': 'bad', 'تحت الصيانة': 'warn' }[s] || '');
const navFor = root => ({ root, detail: id => renderDetail(root, id), list: () => renderList(root) });
const has = v => v && v !== 'NA';

// الأثاث الطبي وما يُعلَّم «لا يخضع للمعايرة» لا تُحسب له مواعيد معايرة
const calExempt = a => a.noCal === 'نعم' || a.category === 'أثاث طبي';
const calOn = a => !!a.nextCal && !calExempt(a);

function dueInfo(a) {
  if (!a.nextCal) return { cls: '', text: 'بلا جدولة معايرة' };
  const d = daysUntil(a.nextCal);
  if (d < 0) return { cls: 'bad', text: `معايرة متأخرة ${-d} يوم` };
  if (d <= 30) return { cls: 'warn', text: `معايرة بعد ${d} يوم` };
  return { cls: 'ok', text: `المعايرة: ${a.nextCal}` };
}

function warrantyInfo(a) {
  if (!a.warrantyEnd) return null;
  const d = daysUntil(a.warrantyEnd);
  if (d < 0) return { cls: 'bad', text: 'الضمان منتهي' };
  if (d <= 90) return { cls: 'warn', text: `الضمان ينتهي بعد ${d} يوم` };
  return { cls: 'ok', text: `الضمان ساري حتى ${a.warrantyEnd}` };
}

function ageText(a) {
  if (!a.supplyDate) return '';
  const months = Math.max(0, Math.floor(-daysUntil(a.supplyDate) / 30.4375));
  const y = Math.floor(months / 12), m = months % 12;
  return [y && `${y} سنة`, m && `${m} شهر`].filter(Boolean).join(' و ') || 'أقل من شهر';
}

const centerCodes = () => { try { return JSON.parse(localStorage.getItem('centerCodes') || '{}'); } catch { return {}; } };
function centerCode(center) {
  const all = centerCodes();
  if (all[center]) return all[center];
  const v = (prompt(`اكتب رمزًا مختصرًا بالأحرف الإنجليزية للمركز «${center}» (مثل MKW2) ليدخل في الباركود:`) || '')
    .trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!v) return '';
  all[center] = v;
  localStorage.setItem('centerCodes', JSON.stringify(all));
  return v;
}
function maxSeq(code, assets) {
  const re = new RegExp('^' + code + '-(\\d+)$');
  return assets.reduce((m, a) => { const x = re.exec(a.tag || ''); return x ? Math.max(m, +x[1]) : m; }, 0);
}
const makeTag = (code, n) => `${code}-${String(n).padStart(3, '0')}`;

const uniq = arr => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
const select = (options, value, placeholder) => {
  const s = h('select', {}, placeholder != null ? h('option', { value: '' }, placeholder) : null,
    ...options.map(o => h('option', { value: o }, o)));
  s.value = value ?? '';
  return s;
};

export const assetsModule = {
  id: 'assets',
  title: 'الأجهزة',
  icon: '🛠️',
  render(root) { renderList(root); },
  destroy() { stopScan(); },
};

/* ---------- القائمة ---------- */
async function renderList(root) {
  root.replaceChildren();
  const assets = await db.all('assets');
  const allLogs = await db.all('logs');
  const woMap = openWOMap(allLogs);
  const remindSet = new Set(allLogs.filter(needsReminder).map(l => l.assetId));

  const centerSel = select(uniq(assets.map(a => a.center)), ui.center, 'كل المراكز');
  const deptSel = select([], '', 'كل الأقسام');
  const catSel = h('select', {}, h('option', { value: '' }, 'كل التصنيفات'),
    ...CATEGORIES.filter(c => assets.some(a => a.category === c)).map(c => h('option', { value: c }, c)));
  catSel.value = ui.category;
  const statusSel = h('select', {}, h('option', { value: '' }, 'كل الحالات (بدون المكهّن)'),
    h('option', { value: WO_FILTER }, '🔧 بلاغات مفتوحة'), h('option', { value: REMIND_FILTER }, '🔔 بلاغات تحتاج تذكيرًا'), ...[...STATUSES, DECOM].map(o => h('option', { value: o }, o)));
  statusSel.value = ui.status;
  const search = h('input', { type: 'search', placeholder: 'بحث بالاسم أو الباركود أو الرقم التسلسلي أو رقم الأصل', value: ui.q });
  const summary = h('div', { class: 'stats' });
  const list = h('div');
  const bulk = h('div');
  const bulkBox = () => {
    bulk.replaceChildren();
    if (!ui.category || ui.category === 'أثاث طبي') return;
    bulk.append(h('button', {
      class: 'btn alt', style: 'margin-top:8px;font-size:13px', onclick: async () => {
        const targets = assets.filter(a => a.category === ui.category && (!ui.center || a.center === ui.center));
        if (!confirm(`تعليم ${targets.length} جهاز من تصنيف «${ui.category}»${ui.center ? ' في ' + ui.center : ''} بأنها لا تخضع للمعايرة؟`)) return;
        for (const a of targets) { a.noCal = 'نعم'; await db.put('assets', a); }
        toast('تم'); renderList(root);
      },
    }, `🚫 استثناء كل أجهزة «${ui.category}» من المعايرة`));
  };

  const fillDepts = () => {
    const inCenter = assets.filter(a => !ui.center || a.center === ui.center);
    deptSel.replaceChildren(h('option', { value: '' }, 'كل الأقسام'), ...uniq(inCenter.map(a => a.department)).map(d => h('option', { value: d }, d)));
    if (!uniq(inCenter.map(a => a.department)).includes(ui.dept)) ui.dept = '';
    deptSel.value = ui.dept;
  };

  const draw = () => {
    const q = ui.q.trim().toLowerCase();
    const rows = assets.filter(a =>
      (!ui.center || a.center === ui.center) && (!ui.dept || a.department === ui.dept) &&
      (!ui.category || a.category === ui.category) &&
      (ui.status === WO_FILTER ? woMap.has(a.id) : ui.status === REMIND_FILTER ? remindSet.has(a.id) : ui.status ? a.status === ui.status : a.status !== DECOM) &&
      (!q || [a.name, a.nameEn, a.model, a.manufacturer, a.serial, a.tag, a.assetNo, a.department].join(' ').toLowerCase().includes(q)))
      .sort((x, y) => (x.center || '').localeCompare(y.center || '', 'ar') || (x.department || '').localeCompare(y.department || '', 'ar') || (x.name || '').localeCompare(y.name || '', 'ar'));

    const bad = rows.filter(a => a.status === 'لا يعمل' || a.status === 'خارج الخدمة').length;
    const late = rows.filter(a => calOn(a) && daysUntil(a.nextCal) < 0).length;
    const warn = rows.filter(a => a.warrantyEnd && daysUntil(a.warrantyEnd) >= 0 && daysUntil(a.warrantyEnd) <= 90).length;
    const wos = rows.filter(a => woMap.has(a.id)).length;
    summary.replaceChildren(
      h('div', {}, h('b', {}, rows.length), 'جهاز'),
      h('div', {}, h('b', {}, bad), 'معطّل / خارج الخدمة'),
      h('div', {}, h('b', {}, late), 'معايرة متأخرة'),
      h('div', { style: 'grid-column:1/-1' }, h('b', {}, wos), 'جهاز عليه بلاغ مفتوح'));
    const nRemind = rows.filter(a => remindSet.has(a.id)).length;
    if (nRemind) summary.append(h('div', { style: 'grid-column:1/-1;cursor:pointer', onclick: () => { ui.status = REMIND_FILTER; statusSel.value = ui.status; draw(); } }, h('b', {}, nRemind), '🔔 جهاز عليه بلاغ يحتاج تذكيرًا بالإيميل'));
    if (warn) summary.append(h('div', { style: 'grid-column:1/-1' }, h('b', {}, warn), 'ضمان ينتهي خلال 90 يومًا'));

    list.replaceChildren(...rows.slice(0, ui.limit).map(card));
    if (rows.length > ui.limit) list.append(h('button', { class: 'btn alt', onclick: () => { ui.limit += PAGE; draw(); } }, `عرض المزيد (${rows.length - ui.limit})`));
    if (!rows.length) list.append(h('p', { class: 'muted' }, assets.length ? 'لا نتائج.' : 'لا توجد أجهزة بعد. أضف جهازًا أو استورد ملف Excel.'));
  };

  const card = a => {
    const due = dueInfo(a), w = warrantyInfo(a), wo = woMap.get(a.id);
    return h('div', { class: 'card click', onclick: () => renderDetail(root, a.id) },
      h('div', { class: 'row between' }, h('b', {}, wo ? woIcon(wo) : null, a.name || '—'), h('span', { class: 'badge ' + statusCls(a.status) }, a.status || 'غير محدد')),
      h('div', { class: 'muted' }, [a.center, a.department].filter(Boolean).join(' · ')),
      h('div', { class: 'muted' }, [has(a.manufacturer) && a.manufacturer, has(a.model) && a.model, a.tag && '#' + a.tag].filter(Boolean).join(' · ')),
      (calOn(a) || w || wo) ? h('div', { class: 'row', style: 'margin-top:6px' },
        wo ? woBadge(wo) : null, calOn(a) ? h('span', { class: 'badge ' + due.cls }, due.text) : null, w ? h('span', { class: 'badge ' + w.cls }, w.text) : null) : null);
  };

  centerSel.onchange = () => { ui.center = centerSel.value; ui.limit = PAGE; fillDepts(); draw(); };
  deptSel.onchange = () => { ui.dept = deptSel.value; ui.limit = PAGE; draw(); };
  catSel.onchange = () => { ui.category = catSel.value; ui.limit = PAGE; draw(); bulkBox(); };
  statusSel.onchange = () => { ui.status = statusSel.value; ui.limit = PAGE; draw(); };
  search.oninput = () => { ui.q = search.value; ui.limit = PAGE; draw(); };

  root.append(
    h('div', { class: 'row between' }, h('h2', { style: 'margin:6px 0' }, `الأجهزة (${assets.length})`),
      h('button', { class: 'btn alt', onclick: () => openMenu(root) }, '☰ القائمة')),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => renderForm(root, { center: ui.center, department: ui.dept }) }, '➕ إضافة جهاز'),
      h('button', { class: 'btn alt', onclick: () => scan(root) }, '📷 مسح باركود')),
    h('div', { style: 'height:8px' }), search,
    h('div', { class: 'grid2', style: 'margin-top:8px' }, centerSel, deptSel),
    h('div', { class: 'grid2', style: 'margin-top:8px' }, statusSel, catSel), bulk,
    h('div', { style: 'height:10px' }), summary, h('div', { style: 'height:10px' }), list,
  );
  fillDepts();
  draw();
  bulkBox();
}

/* ---------- تصدير ---------- */
async function exportAssetsXLSX() {
  const assets = await db.all('assets');
  const logs = await db.all('logs');
  const stat = {};
  for (const l of logs) {
    const s = (stat[l.assetId] ??= { faults: 0, cost: 0 });
    if (l.type === 'wo' || l.type === 'cm') s.faults++;
    s.cost += Number(l.cost) || 0;
  }
  const extra = ['الحالة بعد التكهين/ملاحظة', 'سعر الجهاز', 'العمر الافتراضي (سنة)', 'عدد البلاغات والأعطال', 'إجمالي تكلفة الصيانة', 'نسبة التكلفة إلى السعر %'];
  downloadXLSX(`devices-${today()}.xlsx`, [[...ASSET_CSV_COLUMNS.map(c => c[1]), ...extra.slice(1)],
    ...assets.map(a => {
      const s = stat[a.id] || { faults: 0, cost: 0 };
      return [...ASSET_CSV_COLUMNS.map(([k]) => a[k] ?? ''), a.price ?? '', a.lifeYears ?? '', s.faults, s.cost || '',
        a.price && s.cost ? Math.round(s.cost / Number(a.price) * 100) : ''];
    })], 'الأجهزة');
}

function downloadTemplate() {
  const sample = { center: 'مركز صحي مثال', department: 'عيادة الطبيب 1', name: 'جهاز قياس ضغط الدم', manufacturer: 'Edan', model: 'M3', serial: 'NA', status: 'يعمل', supplyDate: '2026-01-15', warrantyYears: '2' };
  downloadXLSX('devices-template.xlsx', [ASSET_CSV_COLUMNS.map(c => c[1]), ASSET_CSV_COLUMNS.map(([k]) => sample[k] ?? '')], 'قالب الأجهزة');
}

async function exportLogsXLSX() {
  const assets = await db.all('assets'), logs = await db.all('logs');
  const byId = Object.fromEntries(assets.map(a => [a.id, a]));
  const rows = [['المركز', 'القسم', 'الجهاز', 'الباركود', 'الرقم التسلسلي', 'التاريخ', 'النوع', 'الفني', 'ملاحظات', 'مقاومة الأرضي Ω', 'تيار التسرب µA', 'النتيجة', 'حالة البلاغ', 'تاريخ الإغلاق', 'الإجراء المتخذ', 'من', 'إلى', 'معايير التكهين', 'التكلفة التقديرية', 'التكلفة الفعلية / العملية', 'عدد المرفقات']];
  for (const l of logs) {
    const a = byId[l.assetId] || {};
    rows.push([a.center, a.department, a.name, a.tag, a.serial, l.date, typeLabel(l.type), l.tech, l.notes, l.earth, l.leakage, l.result,
      l.type === 'wo' ? l.status : '', l.closeDate, l.resolution,
      l.type === 'transfer' ? [l.fromCenter, l.fromDept].filter(Boolean).join(' / ') : '', l.type === 'transfer' ? [l.toCenter, l.toDept].filter(Boolean).join(' / ') : '',
      (l.criteria || []).join('، '), l.estCost ?? '', l.cost ?? '', l.attachments?.length || '']);
  }
  downloadXLSX(`maintenance-log-${today()}.xlsx`, rows, 'سجل الصيانة');
}

function importBackup(root) {
  const inp = h('input', { type: 'file', accept: 'application/json' });
  inp.onchange = async () => {
    try {
      const data = validateBackup(JSON.parse(await inp.files[0].text()));
      const when = data.exportedAt ? new Date(data.exportedAt).toLocaleString('ar-SA') : 'غير معروف';
      if (!confirm(`نسخة بتاريخ ${when}: ${data.assets.length} جهاز و${data.logs.length} سجل. سيتم استبدال كل البيانات الحالية بها. متابعة؟`)) return;
      await importAll(data);
      toast('تمت الاستعادة');
      renderList(root);
    } catch (e) { toast(e.message || 'ملف غير صالح', 8000); }
  };
  inp.click();
}

// دمج نسخة احتياطية (JSON) من مركز آخر دون مسح بياناتك:
// جهاز موجود (يُطابَق بالباركود/رقم الأصل/التسلسلي) يُحدَّث فقط إن كانت نسخته
// الواردة أحدث من الموجودة، فلا يرجع الدمج بالبيانات إلى الوراء. وجهاز جديد
// يُضاف، والسجلات والقياسات الناقصة تُضاف بلا تكرار.
function mergeBackup(root) {
  const inp = h('input', { type: 'file', accept: 'application/json,.json', multiple: true });
  inp.onchange = async () => {
    try {
      const files = [...inp.files];
      if (!files.length) return;
      const datas = [];
      for (const f of files) {
        const txt = await f.text();
        if (txt.startsWith('PK')) throw new Error(`«${f.name}» ملف Excel. لإدخال أجهزة من Excel استخدم زر «استيراد من Excel / CSV». أما «دمج نسخة مركز» فللنسخ الاحتياطية بصيغة JSON فقط.`);
        let d;
        try { d = JSON.parse(txt); } catch { throw new Error(`«${f.name}» ليس نسخة احتياطية JSON صالحة.`); }
        if (!Array.isArray(d.assets)) throw new Error(`«${f.name}» ليس نسخة احتياطية من هذا البرنامج.`);
        datas.push(d);
      }
      const existing = await db.all('assets');
      const logsAll = await db.all('logs');
      const measAll = await db.all('measurements');
      const keyMap = new Map();
      existing.forEach(a => dupKeys(a).forEach(k => keyMap.set(k, a)));
      const sig = l => [l.assetId, l.type, l.date, l.notes || '', l.status || '', l.closeDate || '', l.cost ?? '', l.tech || '', l.resolution || ''].join('|');
      const seenLogs = new Set(logsAll.map(sig));
      const measSig = m => { const { id, ...rest } = m; return JSON.stringify(rest); };
      const seenMeas = new Set(measAll.map(measSig));
      const plan = [];
      let nNew = 0, nUpd = 0, nSkip = 0, nLogs = 0, nMeas = 0;
      for (const d of datas) for (const a of d.assets) {
        const match = dupKeys(a).map(k => keyMap.get(k)).find(Boolean);
        const newer = !match || incomingIsNewer(match, a, d.exportedAt);
        plan.push({ a, match, newer, logs: (d.logs || []).filter(l => l.assetId === a.id) });
        if (!match) nNew++; else if (newer) nUpd++; else nSkip++;
      }
      if (!confirm(`سيُضاف ${nNew} جهاز جديد ويُحدَّث ${nUpd} جهاز موجود` +
        (nSkip ? `، ويُبقى ${nSkip} جهاز كما هو لأن نسخته الحالية أحدث من الواردة` : '') +
        `. متابعة؟`)) return;
      for (const { a, match, newer, logs } of plan) {
        let id;
        if (match && !newer) {
          id = match.id;
        } else {
          const rec = { ...a }; delete rec.id;
          if (match) rec.id = match.id;
          id = await db.putRaw('assets', rec);
          dupKeys({ ...rec, id }).forEach(k => keyMap.set(k, { ...rec, id }));
        }
        for (const l of logs) {
          const nl = { ...l, assetId: id }; delete nl.id;
          if (seenLogs.has(sig(nl))) continue;
          seenLogs.add(sig(nl)); await db.put('logs', nl); nLogs++;
        }
      }
      for (const d of datas) for (const m of d.measurements || []) {
        if (seenMeas.has(measSig(m))) continue;
        seenMeas.add(measSig(m));
        const nm = { ...m }; delete nm.id;
        await db.put('measurements', nm); nMeas++;
      }
      toast(`تم الدمج: ${nNew} جديد، ${nUpd} محدّث، ${nSkip} أُبقي كما هو، ${nLogs} سجل، ${nMeas} قياس`, 6000);
      renderList(root);
    } catch (e) { toast(e.message || 'تعذّر الدمج', 8000); }
  };
  inp.click();
}

/* ---------- الاستيراد من Excel / CSV ---------- */
function pickImport(root) {
  const inp = h('input', { type: 'file', accept: '.xlsx,.csv,.txt' });
  inp.onchange = async () => {
    const file = inp.files[0];
    if (!file) return;
    try {
      const table = await readTable(file);
      let res = tableToAssets(table);
      if (res.error) return toast(res.error, 6000);
      if (!res.centers.length) {
        const c = (prompt('الملف بلا عمود للمركز. اكتب اسم المركز الصحي لهذه الأجهزة:') || '').trim();
        if (!c) return;
        res = tableToAssets(table, c);
      }
      showImportPreview(root, res, file.name);
    } catch (e) { toast('تعذّرت قراءة الملف: ' + (e.message || e), 6000); }
  };
  inp.click();
}

async function showImportPreview(root, res, fileName) {
  const existing = await db.all('assets');
  const seen = new Set(existing.flatMap(dupKeys));
  const fresh = [], dups = [];
  for (const a of res.assets) {
    const keys = dupKeys(a);
    if (keys.some(k => seen.has(k))) dups.push(a); else { fresh.push(a); keys.forEach(k => seen.add(k)); }
  }
  const perCenter = {};
  fresh.forEach(a => { perCenter[a.center] = (perCenter[a.center] || 0) + 1; });
  const noTag = fresh.filter(a => !a.tag).length;

  root.replaceChildren(
    h('h2', {}, 'معاينة الاستيراد'),
    h('div', { class: 'card' },
      h('div', { class: 'muted' }, fileName),
      h('div', {}, `أجهزة جديدة: `, h('b', {}, fresh.length)),
      h('div', {}, `مكررة (موجودة مسبقًا وستُتجاهل): `, h('b', {}, dups.length)),
      h('div', {}, `سيُولَّد باركود تلقائي لـ `, h('b', {}, noTag), ' جهازًا بلا باركود'),
      h('div', {}, `بلا رقم تسلسلي (NA): `, h('b', {}, fresh.filter(a => a.serial === 'NA').length)),
      h('div', {}, `بلا موديل (NA): `, h('b', {}, fresh.filter(a => a.model === 'NA').length)),
      h('h3', {}, 'حسب المركز'),
      ...Object.entries(perCenter).map(([c, n]) => h('div', {}, `${c}: `, h('b', {}, n))),
      res.unknownNames.length ? h('div', { class: 'notice' }, 'أسماء أصناف غير مصنّفة ستبقى كما هي (أضف لها قاعدة في importer.js): ' + res.unknownNames.map(([n, c]) => `${n} (${c})`).join('، ')) : null),
    h('div', { class: 'row' },
      h('button', {
        class: 'btn', disabled: !fresh.length, onclick: async () => {
          const all = [...existing, ...fresh];   // يشمل الباركودات الموجودة في الملف حتى لا يتكرر الرقم المولَّد
          const counters = {};
          for (const a of fresh) {
            if (!a.tag) {
              const code = centerCode(a.center) || 'ASSET';
              counters[code] ??= maxSeq(code, all);
              a.tag = makeTag(code, ++counters[code]);
            }
            await db.put('assets', a);
            all.push(a);
          }
          toast(`تم استيراد ${fresh.length} جهازًا`);
          renderList(root);
        },
      }, `تأكيد استيراد ${fresh.length}`),
      h('button', { class: 'btn alt', onclick: () => renderList(root) }, 'إلغاء')),
  );
}

/* ---------- مسح الباركود ---------- */
let scanStream = null, scanTimer = null;
function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  scanStream?.getTracks().forEach(t => t.stop()); scanStream = null;
}

async function scan(root) {
  if (!('BarcodeDetector' in window)) {
    const code = prompt('المتصفح لا يدعم المسح الآلي. أدخل الباركود يدويًا:');
    if (code) openByCode(root, code.trim());
    return;
  }
  try {
    const wanted = ['qr_code', 'code_128', 'code_39', 'ean_13', 'data_matrix', 'pdf417'];
    const supported = await BarcodeDetector.getSupportedFormats();
    const detector = new BarcodeDetector({ formats: wanted.filter(f => supported.includes(f)) });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    const video = h('video', { autoplay: true, playsinline: true, muted: true });
    video.srcObject = scanStream;
    root.replaceChildren(h('h2', {}, 'مسح باركود الجهاز'), video,
      h('button', { class: 'btn alt', onclick: () => { stopScan(); renderList(root); } }, 'إلغاء'));
    await video.play();
    scanTimer = setInterval(async () => {
      try {
        const found = await detector.detect(video);
        if (found.length) { const v = found[0].rawValue; stopScan(); openByCode(root, v); }
      } catch { /* تجاهل */ }
    }, 400);
  } catch (e) {
    stopScan();
    toast('تعذّر تشغيل الكاميرا: ' + (e.message || e.name));
  }
}

async function openByCode(root, code) {
  const all = await db.all('assets');
  const a = all.find(x => x.tag === code) || all.find(x => x.assetNo === code) || all.find(x => x.serial === code);
  if (a) return renderDetail(root, a.id);
  if (confirm(`لا يوجد جهاز بالرمز "${code}". إضافته الآن؟`)) renderForm(root, { tag: code });
  else renderList(root);
}

/* ---------- نموذج الجهاز ---------- */
async function renderForm(root, a = {}) {
  const all = await db.all('assets');
  const f = {};
  const input = (key, label, attrs = {}) => {
    f[key] = h('input', { value: a[key] ?? '', ...attrs });
    return h('div', {}, h('label', {}, label), f[key]);
  };
  const names = [...new Map(CANON.map(c => [c[1], c[1]])).keys()];

  f.category = select(CATEGORIES, a.category || '', 'اختر التصنيف');
  f.status = select(a.status === DECOM ? [...STATUSES, DECOM] : STATUSES, a.status || 'يعمل');
  f.tag = h('input', { value: a.tag ?? '', placeholder: 'الباركود الملصق على الجهاز' });
  f.noCal = h('select', {}, h('option', { value: '' }, 'يخضع للمعايرة'), h('option', { value: 'نعم' }, 'لا يخضع للمعايرة'));
  f.noCal.value = a.noCal || '';
  f.contract = select(['يوجد', 'لا يوجد'], a.contract || '', 'عقد الصيانة: غير محدد');
  f.notes = h('textarea', { placeholder: 'ملاحظات' }); f.notes.value = a.notes || '';

  const nameField = input('name', 'اسم الجهاز (الصنف) *', { list: 'dl-names', placeholder: 'اختر من القائمة أو اكتب' });
  f.name.onchange = () => {
    const c = canonicalName(f.name.value, '');
    if (c.known) { f.name.value = c.name; if (!f.nameEn.value) f.nameEn.value = c.nameEn; if (!f.category.value) f.category.value = c.category; }
  };

  const genBtn = h('button', {
    class: 'btn alt', type: 'button', onclick: () => {
      const center = f.center.value.trim();
      if (!center) return toast('اكتب اسم المركز أولًا');
      const code = centerCode(center);
      if (code) f.tag.value = makeTag(code, maxSeq(code, all) + 1);
    },
  }, 'توليد');

  root.replaceChildren(
    h('h2', {}, a.id ? 'تعديل جهاز' : 'جهاز جديد'),
    h('datalist', { id: 'dl-names' }, ...names.map(n => h('option', { value: n }))),
    h('datalist', { id: 'dl-centers' }, ...uniq(all.map(x => x.center)).map(n => h('option', { value: n }))),
    h('datalist', { id: 'dl-depts' }, ...uniq(all.map(x => x.department)).map(n => h('option', { value: n }))),
    h('div', { class: 'grid2' }, input('center', 'المركز الصحي *', { list: 'dl-centers' }), input('department', 'القسم', { list: 'dl-depts' })),
    nameField,
    h('div', { class: 'grid2' }, input('nameEn', 'الاسم بالإنجليزية'), h('div', {}, h('label', {}, 'التصنيف'), f.category)),
    h('div', { class: 'grid2' }, input('manufacturer', 'الشركة الصانعة'), input('model', 'الموديل')),
    h('div', { class: 'grid2' }, input('serial', 'الرقم التسلسلي'), input('assetNo', 'رقم الأصل (وزارة)')),
    h('label', {}, 'الباركود (على الجهاز)'), h('div', { class: 'row' }, h('div', { class: 'grow' }, f.tag), genBtn),
    h('label', {}, 'حالة الجهاز'), f.status,
    h('h3', {}, 'التوريد والضمان'),
    h('div', { class: 'grid2' }, input('supplyDate', 'تاريخ التوريد', { type: 'date' }), input('warrantyYears', 'سنوات الضمان', { type: 'number', min: 0, step: '0.5', inputmode: 'decimal' })),
    h('div', { class: 'grid2' }, input('warrantyStart', 'بداية الضمان', { type: 'date' }), input('warrantyEnd', 'نهاية الضمان', { type: 'date' })),
    h('div', { class: 'muted' }, 'اترك البداية فارغة لتساوي تاريخ التوريد، واترك النهاية فارغة لتُحسب من البداية وعدد السنوات.'),
    h('label', {}, 'عقد الصيانة'), f.contract,
    input('price', 'سعر الجهاز (ريال)', { type: 'number', min: 0, step: 'any', inputmode: 'decimal' }),
    input('lifeYears', 'العمر الافتراضي للجهاز (سنوات) — يُستخدم عند التكهين', { type: 'number', min: 1, step: '0.5', inputmode: 'decimal' }),
    h('h3', {}, 'المعايرة'),
    h('label', {}, 'هل يخضع الجهاز للمعايرة؟'), f.noCal,
    h('div', { class: 'grid2' }, input('lastCal', 'تاريخ آخر معايرة', { type: 'date' }), input('calMonths', 'دورة المعايرة (أشهر)', { type: 'number', min: 1, inputmode: 'numeric' })),
    h('label', {}, 'ملاحظات'), f.notes,
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          const rec = { ...a };
          for (const k of Object.keys(f)) rec[k] = f[k].value.trim();
          if (!rec.name) return toast('اسم الجهاز مطلوب');
          if (!rec.center) return toast('اسم المركز مطلوب');
          for (const k of ['model', 'serial', 'manufacturer']) rec[k] = rec[k] || 'NA';
          if (rec.tag && all.some(x => x.tag === rec.tag && x.id !== a.id)) return toast('هذا الباركود مستخدم لجهاز آخر');
          if (rec.warrantyYears && !rec.warrantyStart && rec.supplyDate) rec.warrantyStart = rec.supplyDate;
          if (rec.warrantyYears && rec.warrantyStart && !rec.warrantyEnd) rec.warrantyEnd = addMonths(rec.warrantyStart, Math.round(Number(rec.warrantyYears) * 12));
          rec.nextCal = rec.lastCal && rec.calMonths ? addMonths(rec.lastCal, rec.calMonths) : '';
          const id = await db.put('assets', rec);
          toast('تم الحفظ');
          renderDetail(root, a.id || id);
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => (a.id ? renderDetail(root, a.id) : renderList(root)) }, 'إلغاء')),
  );
}

/* ---------- تفاصيل الجهاز والسجل ---------- */
async function renderDetail(root, id) {
  const a = await db.get('assets', id);
  if (!a) return renderList(root);
  const nav = navFor(root); nav.id = id;
  const logs = (await db.byIndex('logs', 'assetId', id)).sort((x, y) => y.date.localeCompare(x.date) || y.id - x.id);
  const due = dueInfo(a), w = warrantyInfo(a), age = ageText(a);
  const wo = openWOMap(logs).get(id);
  const spent = logs.reduce((t, l) => t + (Number(l.cost) || 0), 0);
  const faults = logs.filter(l => l.type === 'wo' || l.type === 'cm').length;
  const ratio = a.price && spent ? Math.round(spent / Number(a.price) * 100) : null;
  const decom = a.status === DECOM;
  const kv = (label, value) => (value ? h('div', {}, h('span', { class: 'muted' }, label + ': '), value) : null);

  root.replaceChildren(...[
    homeBar(nav),
    h('h2', {}, wo ? woIcon(wo) : null, a.name),
    decom ? h('div', { class: 'notice' }, `هذا الجهاز مكهّن${a.decomDate ? ' بتاريخ ' + a.decomDate : ''}.`) : null,
    h('div', { class: 'card' },
      h('div', { class: 'row' }, h('span', { class: 'badge ' + statusCls(a.status) }, a.status || 'غير محدد'),
        wo ? woBadge(wo) : null,
        calOn(a) ? h('span', { class: 'badge ' + due.cls }, due.text) : null, w ? h('span', { class: 'badge ' + w.cls }, w.text) : null),
      h('div', { style: 'height:8px' }),
      kv('الاسم بالإنجليزية', a.nameEn), kv('التصنيف', a.category),
      kv('المركز', a.center), kv('القسم', a.department),
      kv('الشركة الصانعة', a.manufacturer), kv('الموديل', a.model), kv('الرقم التسلسلي', a.serial),
      kv('الباركود', a.tag), kv('رقم الأصل (وزارة)', a.assetNo),
      kv('تاريخ التوريد', a.supplyDate), kv('عمر الجهاز', age), kv('العمر الافتراضي', a.lifeYears && a.lifeYears + ' سنة'),
      kv('سنوات الضمان', a.warrantyYears), kv('بداية الضمان', a.warrantyStart), kv('نهاية الضمان', a.warrantyEnd),
      kv('عقد الصيانة', a.contract), kv('سعر الجهاز', money(a.price)),
      kv('عدد البلاغات والأعطال', faults || ''), kv('إجمالي تكلفة الصيانة', money(spent || '')), kv('نسبة التكلفة إلى سعر الجهاز', ratio != null ? ratio + '%' : ''),
      calExempt(a) ? kv('المعايرة', 'لا يخضع للمعايرة') : kv('آخر معايرة', a.lastCal), calExempt(a) ? null : kv('دورة المعايرة', a.calMonths && a.calMonths + ' شهر'), kv('ملاحظات', a.notes)),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => renderLogForm(nav, a) }, '➕ تسجيل عملية'),
      h('button', { class: 'btn', onclick: () => renderWOForm(nav, a) }, '🔧 فتح بلاغ / أمر عمل')),
    h('div', { style: 'height:6px' }),
    h('div', { class: 'row' },
      h('button', { class: 'btn alt', onclick: () => renderTransferForm(nav, a) }, '🔁 نقل الجهاز'),
      decom ? null : h('button', { class: 'btn alt', onclick: () => renderDecomForm(nav, a) }, '🗄️ تكهين الجهاز'),
      h('button', { class: 'btn alt', onclick: () => renderForm(root, a) }, 'تعديل'),
      h('button', {
        class: 'btn danger', onclick: async () => {
          if (!confirm('حذف الجهاز وكل سجلاته؟')) return;
          for (const l of logs) await db.del('logs', l.id);
          await db.del('assets', a.id);
          renderList(root);
        },
      }, 'حذف')),
    h('h3', {}, `السجل (${logs.length})`),
    ...logs.map(l => logCard(l, a, nav)),
    ...(logs.length ? [] : [h('p', { class: 'muted' }, 'لا توجد سجلات بعد.')]),
  ].filter(Boolean));
}

/* ---------- تغيير اسم مركز ---------- */
async function renameCenter(root) {
  const assets = await db.all('assets');
  const centers = uniq(assets.map(a => a.center));
  const old = select(centers, ui.center || centers[0] || '');
  const nu = h('input', { placeholder: 'الاسم الجديد للمركز' });
  root.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'btn alt', onclick: () => renderList(root) }, '🏠 الرئيسية')),
    h('h2', {}, '✏️ تغيير اسم مركز'),
    h('div', { class: 'notice' }, 'يُغيَّر اسم المركز في كل أجهزته وسجلات النقل ورمز الباركود وإعدادات الإيميل. إن كتبت اسم مركز موجود فسيُدمج المركزان.'),
    h('label', {}, 'المركز'), old, h('label', {}, 'الاسم الجديد'), nu,
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          const from = old.value, to = nu.value.trim();
          if (!from || !to) return toast('اختر المركز واكتب الاسم الجديد');
          if (from === to) return toast('الاسم الجديد مطابق للقديم');
          const merge = centers.includes(to);
          if (!confirm(merge ? `«${to}» موجود، سيُدمج «${from}» فيه. متابعة؟` : `تغيير «${from}» إلى «${to}»؟`)) return;
          let n = 0;
          for (const a of assets) if (a.center === from) { a.center = to; await db.put('assets', a); n++; }
          for (const l of await db.all('logs')) {
            let ch = false;
            if (l.fromCenter === from) { l.fromCenter = to; ch = true; }
            if (l.toCenter === from) { l.toCenter = to; ch = true; }
            if (ch) await db.put('logs', l);
          }
          const codes = centerCodes();
          if (codes[from] && !codes[to]) codes[to] = codes[from];
          delete codes[from];
          localStorage.setItem('centerCodes', JSON.stringify(codes));
          renameMailCenter(from, to);
          if (ui.center === from) ui.center = to;
          toast(`تم تغيير اسم المركز (${n} جهاز)`);
          renderList(root);
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => renderList(root) }, 'إلغاء')));
}

/* ---------- القائمة الجانبية: الاستيراد والتصدير / الإعدادات / النسخ الاحتياطي ---------- */
async function clearAll(root) {
  if (!confirm('سيتم حذف كل الأجهزة والسجلات والقياسات نهائيًا. متابعة؟')) return;
  if (!confirm('تأكيد أخير: هل أنت متأكد من مسح كل البيانات؟')) return;
  for (const s of ['assets', 'logs', 'measurements']) await db.clear(s);
  toast('تم مسح كل البيانات');
  renderList(root);
}

function openMenu(root) {
  document.getElementById('drawer')?.remove();
  const close = () => { document.getElementById('drawer')?.remove(); };
  const act = fn => () => { close(); fn(); };
  const item = (label, fn, cls = 'btn alt') => h('button', { class: cls + ' drawer-item', onclick: act(fn) }, label);
  const groups = [
    ['📥 الاستيراد والتصدير', [
      item('استيراد من Excel / CSV', () => pickImport(root)),
      item('تنزيل قالب Excel', () => downloadTemplate()),
      item('تصدير الأجهزة (Excel)', () => exportAssetsXLSX()),
      item('تصدير السجلات (Excel)', () => exportLogsXLSX())]],
    ['⚙️ الإعدادات والإدارة', [
      item('✉️ إعدادات الإيميل', () => renderMailSettings(root, () => renderList(root))),
      item('✏️ تغيير اسم مركز', () => renameCenter(root))]],
    ['💾 النسخ الاحتياطي', [
      item('نسخة احتياطية JSON', async () => downloadJSON(`biomed-backup-${today()}.json`, await exportAll())),
      item('استعادة نسخة', () => importBackup(root)),
      item('دمج نسخة مركز', () => mergeBackup(root)),
      item('مسح كل البيانات', () => clearAll(root), 'btn danger')]],
  ];
  const sections = groups.map(([title, btns], i) => {
    const body = h('div', { class: 'drawer-body' }, ...btns);
    const head = h('button', { class: 'drawer-head', type: 'button' }, h('span', {}, title), h('span', { class: 'chev' }, '‹'));
    const box = h('div', { class: 'drawer-sec' }, head, body);
    head.onclick = () => {
      const open = !box.classList.contains('open');
      sections.forEach(x => x.classList.remove('open'));
      if (open) box.classList.add('open');
    };
    return box;
  });
  const panel = h('aside', { class: 'drawer-panel' },
    h('div', { class: 'row between', style: 'margin-bottom:10px' }, h('b', {}, 'القائمة'), h('button', { class: 'btn alt', style: 'padding:4px 12px', onclick: close }, '✕')),
    ...sections);
  document.body.append(h('div', { id: 'drawer' }, h('div', { class: 'drawer-bg', onclick: close }), panel));
}
