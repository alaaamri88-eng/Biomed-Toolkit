// أحداث الجهاز: عمليات الصيانة والمعايرة والفحص، بلاغات الأعطال/أوامر العمل، نقل الجهاز، التكهين.
// تُخزَّن كلها في مخزن logs بحقل type: pm | cm | cal | est | wo | transfer | decom
// nav = { root, detail(id), list() } تُمرَّر من assets.js لتجنّب الاستيراد الدائري.
import { db } from './db.js';
import { h, toast, today, addMonths, daysUntil } from './util.js';
import { showReport } from './report.js';
import { sendWO, mailCfg, lastMail, needsReminder, REMIND_DAYS as MAIL_DAYS } from './mail.js';

export const LOG_TYPES = { pm: 'صيانة وقائية', cm: 'صيانة تصحيحية', cal: 'معايرة', est: 'فحص السلامة الكهربائية' };
export const EVENT_TYPES = { wo: 'بلاغ عطل / أمر عمل', transfer: 'نقل الجهاز', decom: 'تكهين الجهاز' };
export const typeLabel = t => LOG_TYPES[t] || EVENT_TYPES[t] || t;

// حدود افتراضية قابلة للتعديل؛ راجع المعيار المعتمد لديكم (مثل IEC 62353) وسياسة المنشأة قبل اعتمادها.
export const SAFETY_LIMITS = { earthOhm: 0.3, leakageUA: 500 };

export const WO_RED_DAYS = 5;            // يتحول لون العلامة إلى الأحمر بعد هذا العدد من الأيام
export const DECOM_CRITERIA = [
  'انتهاء العمر الافتراضي',
  'تكرار الأعطال',
  'توقف خط الإنتاج أو عدم توفر قطع غيار في السوق',
  'ارتفاع تكاليف الإصلاح',
  'الإحلال (استبدال بجهاز جديد)',
];
const PRIORITIES = ['عادية', 'عاجلة', 'حرجة'];
const WO_AFTER = ['يعمل', 'تحت الصيانة', 'لا يعمل', 'خارج الخدمة'];

const daysSince = d => -daysUntil(d);
const isOpenWO = l => l.type === 'wo' && l.status !== 'مغلق';
const pad = n => String(n).padStart(4, '0');
const put = (root, ...nodes) => root.replaceChildren(...nodes.filter(Boolean));   // يتجاهل null
const fresh = id => db.get('assets', id);

/* ---------- التكلفة والمرفقات ---------- */
export const money = v => (v === '' || v == null || isNaN(Number(v)) ? '' : Number(v).toLocaleString('en-US') + ' ريال');
const numOrNull = el => (el.value === '' ? null : Number(el.value));
const setNum = (rec, key, el) => { const n = numOrNull(el); if (n == null || n < 0) delete rec[key]; else rec[key] = n; };
export const COST_RATIO = 0.5;       // نسبة تكلفة الصيانة إلى سعر الجهاز التي تُقترح عندها حالة «ارتفاع التكلفة»

const MAX_PDF = 3 * 1024 * 1024;
const readDataURL = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
async function readAttachment(file) {
  if (file.type.startsWith('image/')) {      // تُضغط الصورة لتبقى النسخة الاحتياطية خفيفة
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return { name: file.name.replace(/\.\w+$/, '') + '.jpg', type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.72) };
    } finally { URL.revokeObjectURL(url); }
  }
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF) throw new Error('حجم الملف أكبر من 3 ميجابايت: ' + file.name);
    return { name: file.name, type: file.type, data: await readDataURL(file) };
  }
  throw new Error('المسموح: صور أو ملفات PDF');
}
async function openAttachment(att) {
  const blob = await (await fetch(att.data)).blob();
  window.open(URL.createObjectURL(blob), '_blank');
}
// تسمية العرض: «مرفق 1 · صورة» / «مرفق 2 · PDF» (الاسم الأصلي يبقى محفوظًا في البيانات)
const attLabel = (a, i) => `مرفق ${i + 1} · ${a.type === 'application/pdf' ? 'PDF' : 'صورة'}`;
const attachRow = list => h('div', { class: 'row', style: 'margin-top:6px' },
  ...list.map((a, i) => h('button', { class: 'btn alt', style: 'padding:4px 10px;font-size:13px', title: a.name, onclick: e => { e.stopPropagation(); openAttachment(a); } }, '📎 ' + attLabel(a, i))));

// حقل المرفقات: يعيد { el, get() }
function attachField(existing = []) {
  let items = [...existing];
  const box = h('div');
  const input = h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true });
  const draw = () => box.replaceChildren(...items.map((a, i) => h('div', { class: 'row between', style: 'margin:4px 0' },
    h('span', { title: a.name }, '📎 ' + attLabel(a, i)), h('button', { class: 'btn alt', type: 'button', style: 'padding:2px 10px', onclick: () => { items.splice(i, 1); draw(); } }, 'إزالة'))));
  input.onchange = async () => {
    for (const f of [...input.files]) {
      try { items.push(await readAttachment(f)); } catch (e) { toast(e.message || 'تعذّرت قراءة الملف', 4000); }
    }
    input.value = ''; draw();
  };
  draw();
  return { el: h('div', {}, h('label', {}, 'مرفقات (صور أو PDF، حتى 3 ميجابايت للملف)'), input, box), get: () => items };
}

/* ---------- علامة المفك ---------- */
const SCREWDRIVER = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><g transform="rotate(-45 12 12)"><rect x="9" y="1.5" width="6" height="9" rx="2"/><rect x="11" y="10" width="2" height="10"/><path d="M10.6 20h2.8L12 23z"/></g></svg>';

// خريطة: معرّف الجهاز -> { count, oldest, days, red } للبلاغات المفتوحة فقط
export function openWOMap(logs) {
  const m = new Map();
  for (const l of logs) {
    if (!isOpenWO(l)) continue;
    const e = m.get(l.assetId) || { count: 0, oldest: l.date };
    e.count++; if (l.date < e.oldest) e.oldest = l.date;
    m.set(l.assetId, e);
  }
  for (const e of m.values()) { e.days = Math.max(0, daysSince(e.oldest)); e.red = e.days >= WO_RED_DAYS; }
  return m;
}
const ageLabel = d => (d === 0 ? 'اليوم' : `منذ ${d} يوم`);

export function woIcon(info) {
  const s = h('span', { class: 'wo-mark', title: 'بلاغ مفتوح ' + ageLabel(info.days) });
  s.innerHTML = SCREWDRIVER;
  s.style.cssText = `color:${info.red ? '#c0392b' : '#f4c20d'};display:inline-flex;vertical-align:middle;margin-inline-end:4px`;
  return s;
}
export function woBadge(info) {
  const b = h('span', { class: 'badge' }, `بلاغ مفتوح ${ageLabel(info.days)}${info.count > 1 ? ` (${info.count})` : ''}`);
  b.style.background = info.red ? '#c0392b' : '#f4c20d';
  b.style.color = info.red ? '#fff' : '#222';
  return b;
}

/* ---------- تنقّل ---------- */
function navBar(nav, backLabel = '→ رجوع') {
  return h('div', { class: 'row', style: 'margin-bottom:8px' },
    backLabel ? h('button', { class: 'btn alt', onclick: () => nav.detail(nav.id) }, backLabel) : null,
    h('button', { class: 'btn alt', onclick: () => nav.list() }, '🏠 الرئيسية'));
}
export const homeBar = nav => h('div', { class: 'row', style: 'margin-bottom:8px' },
  h('button', { class: 'btn alt', onclick: () => nav.list() }, '🏠 الرئيسية (قائمة الأجهزة)'));

/* ---------- تقارير ---------- */
const assetSection = a => ({
  heading: 'بيانات الجهاز',
  rows: [['اسم الجهاز', a.name], ['المركز الصحي', a.center], ['القسم', a.department],
    ['الشركة الصانعة', a.manufacturer === 'NA' ? '' : a.manufacturer], ['الموديل', a.model === 'NA' ? '' : a.model],
    ['الرقم التسلسلي', a.serial === 'NA' ? '' : a.serial], ['الباركود', a.tag], ['رقم الأصل', a.assetNo]],
});

function reportFor(l, a) {
  if (l.type === 'wo') {
    const open = l.status !== 'مغلق';
    return {
      title: 'بلاغ عطل / أمر عمل', subtitle: a.name, ref: 'WO-' + pad(l.id),
      sections: [assetSection(a),
        { heading: 'تفاصيل البلاغ', rows: [['تاريخ البلاغ', l.date], ['الأولوية', l.priority], ['مقدّم البلاغ', l.reporter],
          ['وصف العطل', l.notes], ['التكلفة التقديرية للإصلاح', money(l.estCost)], ['حالة البلاغ', l.status || 'مفتوح'],
          ['المدة المنقضية', open ? ageLabel(Math.max(0, daysSince(l.date))) : '']] },
        { heading: 'الإغلاق', rows: [['تاريخ الإغلاق', l.closeDate], ['الإجراء المتخذ', l.resolution], ['التكلفة الفعلية', money(l.cost)], ['الفني المنفذ', l.tech],
          ['مدة الإصلاح', l.closeDate ? Math.max(0, daysSince(l.date) - daysSince(l.closeDate)) + ' يوم' : '']] }],
      signatures: ['مقدّم البلاغ', 'الفني المنفذ', 'مدير المركز الصحي'],
    };
  }
  if (l.type === 'transfer') {
    return {
      title: 'نقل جهاز', subtitle: a.name, ref: 'TR-' + pad(l.id),
      sections: [assetSection({ ...a, center: l.toCenter, department: l.toDept }),
        { heading: 'بيانات النقل', rows: [['تاريخ النقل', l.date], ['من مركز', l.fromCenter], ['من قسم', l.fromDept],
          ['إلى مركز', l.toCenter], ['إلى قسم', l.toDept], ['سبب النقل', l.reason], ['المنفّذ', l.tech], ['ملاحظات', l.notes]] }],
      signatures: ['المركز المُسلِّم', 'المركز المستلم', 'مهندس الأجهزة الطبية'],
    };
  }
  if (l.type === 'decom') {
    return {
      title: 'تكهين جهاز', subtitle: a.name, ref: 'DC-' + pad(l.id),
      sections: [assetSection(a),
        { heading: 'قرار التكهين', rows: [['تاريخ التكهين', l.date], ['معايير التكهين المحققة', (l.criteria || []).map(c => '• ' + c).join('\n')],
          ['اعتماد / لجنة التكهين', l.approver], ['ملاحظات', l.notes]] }],
      signatures: ['مهندس الأجهزة الطبية', 'لجنة التكهين', 'مدير المركز الصحي'],
    };
  }
  return {
    title: 'تقرير ' + typeLabel(l.type), subtitle: a.name, ref: 'OP-' + pad(l.id),
    sections: [assetSection(a),
      { heading: 'تفاصيل العملية', rows: [['النوع', typeLabel(l.type)], ['التاريخ', l.date], ['الفني', l.tech],
        ...(l.type === 'est' ? [['مقاومة الأرضي', l.earth + ' Ω'], ['تيار التسرب', l.leakage + ' µA'], ['النتيجة', l.result]] : []),
        ['التكلفة', money(l.cost)], ['ملاحظات', l.notes]] }],
    signatures: ['الفني', 'مهندس الأجهزة الطبية', 'مدير المركز الصحي'],
  };
}

/* ---------- بطاقة حدث ---------- */
export function logCard(l, a, nav) {
  const root = nav.root;
  const reload = () => nav.detail(a.id);
  const head = [h('b', {}, typeLabel(l.type)), h('span', { class: 'muted' }, l.date)];
  const body = [];
  if (l.type === 'wo') {
    const open = l.status !== 'مغلق';
    const info = open ? { days: Math.max(0, daysSince(l.date)), count: 1 } : null;
    if (info) info.red = info.days >= WO_RED_DAYS;
    body.push(h('div', { class: 'row' },
      open ? woBadge(info) : h('span', { class: 'badge ok' }, 'مغلق'),
      l.priority && l.priority !== 'عادية' ? h('span', { class: 'badge bad' }, l.priority) : null));
    if (l.notes) body.push(h('div', {}, 'العطل: ' + l.notes));
    if (l.estCost != null) body.push(h('div', { class: 'muted' }, 'التكلفة التقديرية: ' + money(l.estCost)));
    if (l.cost != null) body.push(h('div', { class: 'muted' }, 'التكلفة الفعلية: ' + money(l.cost)));
    if (l.reporter) body.push(h('div', { class: 'muted' }, 'مقدّم البلاغ: ' + l.reporter));
    if (!open) body.push(h('div', { class: 'muted' }, `أُغلق في ${l.closeDate || '—'}${l.resolution ? ' · ' + l.resolution : ''}`));
    const lm = lastMail(l);
    if (lm) body.push(h('div', { class: 'muted' }, `✉️ آخر إرسال بالإيميل: ${lm.date} (${l.mails.length} مرة)`));
    if (needsReminder(l)) body.push(h('div', { class: 'notice' }, `🔔 مضى ${MAIL_DAYS} أيام أو أكثر على آخر إرسال والبلاغ ما زال مفتوحًا — أعد الإرسال للتذكير.`));
  } else if (l.type === 'transfer') {
    body.push(h('div', {}, `من: ${[l.fromCenter, l.fromDept].filter(Boolean).join(' / ')}`));
    body.push(h('div', {}, `إلى: ${[l.toCenter, l.toDept].filter(Boolean).join(' / ')}`));
    if (l.reason) body.push(h('div', { class: 'muted' }, 'السبب: ' + l.reason));
    if (l.notes) body.push(h('div', {}, l.notes));
  } else if (l.type === 'decom') {
    body.push(h('div', {}, 'المعايير: ' + (l.criteria || []).join('، ')));
    if (l.approver) body.push(h('div', { class: 'muted' }, 'الاعتماد: ' + l.approver));
    if (l.notes) body.push(h('div', {}, l.notes));
  } else {
    if (l.type === 'est') body.push(h('div', {}, `الأرضي: ${l.earth} Ω · التسرب: ${l.leakage} µA · `,
      h('span', { class: l.result === 'ناجح' ? 'pass' : 'fail' }, l.result)));
    if (l.tech) body.push(h('div', { class: 'muted' }, 'الفني: ' + l.tech));
    if (l.cost != null) body.push(h('div', { class: 'muted' }, 'التكلفة: ' + money(l.cost)));
    if (l.notes) body.push(h('div', {}, l.notes));
  }
  if (l.attachments?.length) body.push(attachRow(l.attachments));
  const edit = opts => {
    if (l.type === 'wo') return renderWOForm(nav, a, l, opts);
    if (l.type === 'transfer') return renderTransferForm(nav, a, l);
    if (l.type === 'decom') return renderDecomForm(nav, a, l);
    return renderLogForm(nav, a, l);
  };
  return h('div', { class: 'card' },
    h('div', { class: 'row between' }, ...head), ...body,
    h('div', { class: 'row', style: 'margin-top:8px' },
      l.type === 'wo' && l.status !== 'مغلق' ? h('button', { class: 'btn', onclick: () => edit({ close: true }) }, '✅ إغلاق البلاغ') : null,
      l.type === 'wo' && l.status !== 'مغلق' ? h('button', {
        class: needsReminder(l) || !lastMail(l) ? 'btn' : 'btn alt',
        onclick: async () => { if (await sendWO(l, a, !!lastMail(l))) reload(); },
      }, lastMail(l) ? '🔔 إرسال تذكير بالإيميل' : '✉️ إرسال بالإيميل') : null,
      h('button', { class: 'btn alt', onclick: () => showReport(reportFor(l, a)) }, '📄 PDF'),
      h('button', { class: 'btn alt', onclick: () => edit() }, 'تعديل'),
      h('button', { class: 'btn alt', onclick: () => deleteLog(l, a, nav).then(ok => ok && reload()) }, 'حذف')));
}

async function syncCal(assetId) {
  const a = await fresh(assetId);
  if (!a) return;
  const cals = (await db.byIndex('logs', 'assetId', assetId)).filter(x => x.type === 'cal').map(x => x.date).sort();
  if (!cals.length) return;                       // لا نمسح قيمة مستوردة من Excel
  a.lastCal = cals[cals.length - 1];
  a.nextCal = a.calMonths ? addMonths(a.lastCal, a.calMonths) : '';
  await db.put('assets', a);
}

async function deleteLog(l, a, nav) {
  if (!confirm(`حذف «${typeLabel(l.type)}» بتاريخ ${l.date}؟`)) return false;
  await db.del('logs', l.id);
  const cur = await fresh(a.id);
  if (l.type === 'cal') await syncCal(a.id);
  if (l.type === 'transfer' && cur && cur.center === l.toCenter && (cur.department || '') === (l.toDept || '')) {
    cur.center = l.fromCenter; cur.department = l.fromDept || '';
    await db.put('assets', cur);
    toast('حُذف النقل وأُعيد الجهاز إلى موقعه السابق');
  } else if (l.type === 'decom' && cur && cur.status === 'مكهّن') {
    cur.status = l.prevStatus || 'غير محدد'; delete cur.decomDate;
    await db.put('assets', cur);
    toast('أُلغي التكهين وأُعيدت حالة الجهاز');
  } else toast('تم الحذف');
  return true;
}

/* ---------- نموذج: تسجيل عملية ---------- */
export function renderLogForm(nav, a, l = null) {
  const root = nav.root; nav.id = a.id;
  const type = h('select', {}, ...Object.entries(LOG_TYPES).map(([k, v]) => h('option', { value: k }, v)));
  type.value = l?.type || 'pm';
  const date = h('input', { type: 'date', value: l?.date || today() });
  const tech = h('input', { placeholder: 'اسم الفني', value: l ? l.tech || '' : localStorage.getItem('tech') || '' });
  const notes = h('textarea', { placeholder: 'ملاحظات، قطع غيار، أعطال...' }); notes.value = l?.notes || '';
  const earth = h('input', { type: 'number', step: '0.001', inputmode: 'decimal', value: l?.earth ?? '' });
  const leak = h('input', { type: 'number', step: '1', inputmode: 'decimal', value: l?.leakage ?? '' });
  const cost = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', placeholder: 'اختياري', value: l?.cost ?? '' });
  const att = attachField(l?.attachments);
  const estBox = h('div', { class: 'card' },
    h('div', { class: 'muted' }, `الحدود الافتراضية: أرضي ≤ ${SAFETY_LIMITS.earthOhm} Ω ، تسرب ≤ ${SAFETY_LIMITS.leakageUA} µA (عدّلها في SAFETY_LIMITS)`),
    h('div', { class: 'grid2' }, h('div', {}, h('label', {}, 'مقاومة الأرضي (Ω)'), earth), h('div', {}, h('label', {}, 'تيار التسرب (µA)'), leak)));
  const calBox = h('div', { class: 'card' }, h('div', { class: 'muted' }, 'سيُحدَّث تاريخ المعايرة القادمة تلقائيًا حسب دورة الجهاز (إن كانت محددة).'));
  const sync = () => { estBox.style.display = type.value === 'est' ? '' : 'none'; calBox.style.display = type.value === 'cal' ? '' : 'none'; };
  type.onchange = sync; sync();

  put(root,
    navBar(nav),
    h('h2', {}, (l ? 'تعديل عملية: ' : 'تسجيل عملية: ') + a.name),
    h('label', {}, 'النوع'), type, h('label', {}, 'التاريخ'), date, h('label', {}, 'الفني'), tech,
    estBox, calBox, h('label', {}, 'التكلفة (ريال)'), cost, h('label', {}, 'ملاحظات'), notes, att.el,
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          const rec = { ...(l || {}), assetId: a.id, type: type.value, date: date.value, tech: tech.value.trim(), notes: notes.value.trim() };
          if (!rec.date) return toast('التاريخ مطلوب');
          delete rec.earth; delete rec.leakage; delete rec.result;
          setNum(rec, 'cost', cost); rec.attachments = att.get(); if (!rec.attachments.length) delete rec.attachments;
          if (rec.type === 'est') {
            if (earth.value === '' || leak.value === '') return toast('أدخل قيم الفحص');
            rec.earth = Number(earth.value); rec.leakage = Number(leak.value);
            rec.result = rec.earth <= SAFETY_LIMITS.earthOhm && rec.leakage <= SAFETY_LIMITS.leakageUA ? 'ناجح' : 'غير ناجح';
          }
          localStorage.setItem('tech', rec.tech);
          await db.put('logs', rec);
          if (rec.type === 'cal' || l?.type === 'cal') await syncCal(a.id);
          toast(rec.result ? 'النتيجة: ' + rec.result : 'تم الحفظ');
          nav.detail(a.id);
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => nav.detail(a.id) }, 'إلغاء')));
}

/* ---------- نموذج: بلاغ عطل / أمر عمل ---------- */
export function renderWOForm(nav, a, l = null, opts = {}) {
  const root = nav.root; nav.id = a.id;
  const date = h('input', { type: 'date', value: l?.date || today() });
  const priority = h('select', {}, ...PRIORITIES.map(p => h('option', { value: p }, p))); priority.value = l?.priority || 'عادية';
  const reporter = h('input', { placeholder: 'اسم مقدّم البلاغ', value: l?.reporter || '' });
  const desc = h('textarea', { placeholder: 'وصف العطل / المشكلة *' }); desc.value = l?.notes || '';
  const estCost = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', placeholder: 'اختياري', value: l?.estCost ?? '' });
  const realCost = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', placeholder: 'اختياري', value: l?.cost ?? '' });
  const att = attachField(l?.attachments);
  const stopped = h('input', { type: 'checkbox' });
  const status = h('select', {}, h('option', { value: 'مفتوح' }, 'مفتوح'), h('option', { value: 'مغلق' }, 'مغلق'));
  status.value = opts.close ? 'مغلق' : l?.status || 'مفتوح';
  const closeDate = h('input', { type: 'date', value: l?.closeDate || today() });
  const resolution = h('textarea', { placeholder: 'الإجراء المتخذ / قطع الغيار المستبدلة' }); resolution.value = l?.resolution || '';
  const tech = h('input', { placeholder: 'الفني المنفذ', value: l ? l.tech || '' : localStorage.getItem('tech') || '' });
  const after = h('select', {}, ...WO_AFTER.map(s => h('option', { value: s }, s))); after.value = 'يعمل';
  const closeBox = h('div', { class: 'card' },
    h('label', {}, 'تاريخ الإغلاق'), closeDate, h('label', {}, 'الإجراء المتخذ'), resolution,
    h('label', {}, 'الفني المنفذ'), tech, h('label', {}, 'التكلفة الفعلية للإصلاح (ريال)'), realCost,
    att.el, h('label', {}, 'حالة الجهاز بعد الإغلاق'), after);
  const sync = () => { closeBox.style.display = status.value === 'مغلق' ? '' : 'none'; };
  status.onchange = sync; sync();

  put(root,
    navBar(nav),
    h('h2', {}, (l ? 'تعديل بلاغ: ' : 'فتح بلاغ عطل / أمر عمل: ') + a.name),
    h('div', { class: 'grid2' }, h('div', {}, h('label', {}, 'تاريخ البلاغ'), date), h('div', {}, h('label', {}, 'الأولوية'), priority)),
    h('label', {}, 'مقدّم البلاغ'), reporter,
    h('label', {}, 'وصف العطل *'), desc,
    h('label', {}, 'التكلفة التقديرية للإصلاح (ريال)'), estCost,
    l ? null : h('label', { class: 'row', style: 'margin:10px 0' }, stopped, 'الجهاز متوقف عن العمل (تحويل حالته إلى «لا يعمل»)'),
    h('label', {}, 'حالة البلاغ'), status, closeBox,
    h('div', { class: 'notice' }, `البلاغ المفتوح يظهر في القائمة الرئيسية بعلامة مفك: أصفر، ثم أحمر بعد ${WO_RED_DAYS} أيام.`),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          if (!desc.value.trim()) return toast('اكتب وصف العطل');
          const rec = { ...(l || {}), assetId: a.id, type: 'wo', date: date.value, priority: priority.value, reporter: reporter.value.trim(),
            notes: desc.value.trim(), status: status.value };
          if (rec.status === 'مغلق') {
            rec.closeDate = closeDate.value; rec.resolution = resolution.value.trim(); rec.tech = tech.value.trim();
            if (rec.closeDate < rec.date) return toast('تاريخ الإغلاق قبل تاريخ البلاغ');
            localStorage.setItem('tech', rec.tech);
          } else { delete rec.closeDate; delete rec.resolution; }
          setNum(rec, 'estCost', estCost);
          if (rec.status === 'مغلق') { setNum(rec, 'cost', realCost); rec.attachments = att.get(); if (!rec.attachments.length) delete rec.attachments; }
          else { delete rec.cost; }
          const newId = await db.put('logs', rec);
          const cur = await fresh(a.id);
          if (cur && cur.status !== 'مكهّن') {
            if (!l && stopped.checked) { cur.status = 'لا يعمل'; await db.put('assets', cur); }
            if (rec.status === 'مغلق' && l?.status !== 'مغلق') { cur.status = after.value; await db.put('assets', cur); }
          }
          toast('تم الحفظ');
          nav.detail(a.id);
          if (!l && rec.status !== 'مغلق' && mailCfg().maint && confirm('إرسال البلاغ الآن بالإيميل إلى فريق الصيانة ومدير المركز؟')) {
            if (await sendWO({ ...rec, id: newId }, cur || a, false)) nav.detail(a.id);
          }
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => nav.detail(a.id) }, 'إلغاء')));
}

/* ---------- نموذج: نقل الجهاز ---------- */
export async function renderTransferForm(nav, a, l = null) {
  const root = nav.root; nav.id = a.id;
  const all = await db.all('assets');
  const uniq = arr => [...new Set(arr.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
  const toCenter = h('input', { list: 'dl-tc', placeholder: 'المركز المستلم *', value: l?.toCenter || '' });
  const toDept = h('input', { list: 'dl-td', placeholder: 'القسم في المركز المستلم', value: l?.toDept || '' });
  const date = h('input', { type: 'date', value: l?.date || today() });
  const reason = h('input', { placeholder: 'سبب النقل (مثال: إعادة توزيع، احتياج)', value: l?.reason || '' });
  const tech = h('input', { placeholder: 'المنفّذ', value: l ? l.tech || '' : localStorage.getItem('tech') || '' });
  const notes = h('textarea', { placeholder: 'ملاحظات' }); notes.value = l?.notes || '';
  const from = l ? { c: l.fromCenter, d: l.fromDept } : { c: a.center, d: a.department };

  put(root,
    navBar(nav),
    h('h2', {}, (l ? 'تعديل نقل: ' : 'نقل جهاز: ') + a.name),
    h('datalist', { id: 'dl-tc' }, ...uniq(all.map(x => x.center)).map(n => h('option', { value: n }))),
    h('datalist', { id: 'dl-td' }, ...uniq(all.map(x => x.department)).map(n => h('option', { value: n }))),
    h('div', { class: 'card' }, h('div', { class: 'muted' }, 'الموقع الحالي (من)'), h('b', {}, [from.c, from.d].filter(Boolean).join(' / '))),
    h('label', {}, 'إلى مركز *'), toCenter, h('label', {}, 'إلى قسم'), toDept,
    h('label', {}, 'تاريخ النقل'), date, h('label', {}, 'سبب النقل'), reason, h('label', {}, 'المنفّذ'), tech, h('label', {}, 'ملاحظات'), notes,
    h('div', { class: 'notice' }, 'الباركود لا يتغير بعد النقل. يُحدَّث مركز الجهاز وقسمه تلقائيًا.'),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          const tc = toCenter.value.trim(), td = toDept.value.trim();
          if (!tc) return toast('اكتب المركز المستلم');
          if (tc === (from.c || '') && td === (from.d || '')) return toast('الموقع الجديد مطابق للموقع الحالي');
          const cur = await fresh(a.id);
          const rec = { ...(l || {}), assetId: a.id, type: 'transfer', date: date.value, fromCenter: from.c, fromDept: from.d || '',
            toCenter: tc, toDept: td, reason: reason.value.trim(), tech: tech.value.trim(), notes: notes.value.trim() };
          const atOld = !l || (cur.center === l.toCenter && (cur.department || '') === (l.toDept || ''));
          await db.put('logs', rec);
          if (atOld) { cur.center = tc; cur.department = td; await db.put('assets', cur); }
          localStorage.setItem('tech', rec.tech);
          toast('تم النقل');
          nav.detail(a.id);
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => nav.detail(a.id) }, 'إلغاء')));
}

/* ---------- نموذج: تكهين الجهاز ---------- */
export async function renderDecomForm(nav, a, l = null) {
  const root = nav.root; nav.id = a.id;
  const logs = await db.byIndex('logs', 'assetId', a.id);
  const yearAgo = addMonths(today(), -12);
  const faults = logs.filter(x => (x.type === 'wo' || x.type === 'cm') && x.date >= yearAgo).length;
  const ageYears = a.supplyDate ? -daysUntil(a.supplyDate) / 365.25 : null;
  const spent = logs.reduce((t, x) => t + (Number(x.cost) || 0), 0);
  const ratio = a.price && spent ? spent / Number(a.price) : 0;
  const lifeOver = a.lifeYears && ageYears != null && ageYears >= Number(a.lifeYears);
  const suggested = l ? new Set(l.criteria || []) : new Set([lifeOver && DECOM_CRITERIA[0], faults >= 3 && DECOM_CRITERIA[1], ratio >= COST_RATIO && DECOM_CRITERIA[3]].filter(Boolean));
  const boxes = DECOM_CRITERIA.map(c => { const i = h('input', { type: 'checkbox' }); i.checked = suggested.has(c); return [c, i]; });
  const date = h('input', { type: 'date', value: l?.date || today() });
  const approver = h('input', { placeholder: 'اسم المعتمد / لجنة التكهين', value: l?.approver || '' });
  const notes = h('textarea', { placeholder: 'ملاحظات / تفاصيل المبررات' }); notes.value = l?.notes || '';
  const hints = [
    a.lifeYears ? `العمر الافتراضي: ${a.lifeYears} سنة${ageYears != null ? ` · عمر الجهاز الحالي: ${ageYears.toFixed(1)} سنة` : ''}` : 'لم يُحدَّد العمر الافتراضي للجهاز (يمكن إضافته من «تعديل»).',
    `البلاغات والأعطال خلال آخر 12 شهرًا: ${faults}`,
    spent ? `إجمالي تكلفة الصيانة والإصلاح: ${money(spent)}${ratio ? ` (${Math.round(ratio * 100)}% من سعر الجهاز)` : a.price ? '' : ' — سعر الجهاز غير مسجّل'}` : 'لا توجد تكاليف مسجّلة.',
  ];

  put(root,
    navBar(nav),
    h('h2', {}, (l ? 'تعديل تكهين: ' : 'تكهين جهاز: ') + a.name),
    h('div', { class: 'card' }, ...hints.map(t => h('div', { class: 'muted' }, t))),
    h('label', {}, 'معايير التكهين المحققة (واحد أو أكثر) *'),
    ...boxes.map(([c, i]) => h('label', { class: 'row', style: 'margin:6px 0' }, i, c)),
    h('label', {}, 'تاريخ التكهين'), date, h('label', {}, 'الاعتماد / لجنة التكهين'), approver, h('label', {}, 'ملاحظات'), notes,
    h('div', { class: 'notice' }, 'بعد التكهين تصبح حالة الجهاز «مكهّن» ويُخفى من القائمة الرئيسية (تظهره بفلتر الحالة).'),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn danger', onclick: async () => {
          const criteria = boxes.filter(([, i]) => i.checked).map(([c]) => c);
          if (!criteria.length) return toast('اختر معيارًا واحدًا على الأقل');
          const cur = await fresh(a.id);
          const rec = { ...(l || {}), assetId: a.id, type: 'decom', date: date.value, criteria, approver: approver.value.trim(), notes: notes.value.trim() };
          if (!l) rec.prevStatus = cur.status || 'غير محدد';
          await db.put('logs', rec);
          cur.status = 'مكهّن'; cur.decomDate = rec.date;
          await db.put('assets', cur);
          toast('تم تكهين الجهاز');
          nav.detail(a.id);
        },
      }, l ? 'حفظ' : 'تأكيد التكهين'),
      h('button', { class: 'btn alt', onclick: () => nav.detail(a.id) }, 'إلغاء')));
}
