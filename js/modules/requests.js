// وحدة طلب التجهيزات: كتالوج الأجهزة والأثاث المعتمد، يختار منه مدير المركز ما يحتاجه (جديد أو إحلال أو تغيير)،
// ثم يُولَّد طلب PDF ورسالة إيميل إلى الجهة المختصة. لا مقارنة بالموجود: القرار لمدير المركز.
// المسودة وسجل الطلبات يُحفظان في هذا الجهاز (localStorage).
import { db } from '../db.js';
import { h, toast, today, daysUntil } from '../util.js';
import { CATALOG } from '../catalog.js';
import { showReport } from '../report.js';
import { mailCfg, openMail } from '../mail.js';

const REASONS = ['احتياج جديد', 'إحلال (متهالك)', 'تغيير / ترقية', 'زيادة عدد'];
const NEEDS_LINK = new Set(['إحلال (متهالك)', 'تغيير / ترقية']);
const DRAFT = 'reqDraft', HIST = 'reqHistory';

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const items = CATALOG.map(([section, group, ar, en, spec, price], id) => ({ id, section, group, ar, en, spec, price }));
const byId = new Map(items.map(i => [i.id, i]));
const money = v => (v || v === 0 ? Number(v).toLocaleString('en-US') + ' ريال' : '');
const SECTIONS = [...new Set(items.map(i => i.section))];

const ui = { q: '', section: '', group: '' };
let draft = load(DRAFT, null) || { center: '', requester: localStorage.getItem('tech') || '', lines: [], ref: '' };
const persist = () => save(DRAFT, draft);
const lineOf = id => draft.lines.find(l => l.id === id);
const total = (lines = draft.lines) => lines.reduce((t, l) => t + (byId.get(l.id)?.price || 0) * (Number(l.qty) || 0), 0);

function newRef() {
  const hist = load(HIST, []);
  const d = today().replace(/-/g, '');
  const n = hist.filter(x => x.ref.includes(d)).length + 1;
  return `REQ-${d}-${String(n).padStart(2, '0')}`;
}

async function centerAssets(center) {
  return (await db.all('assets')).filter(a => a.center === center && a.status !== 'مكهّن')
    .sort((x, y) => (x.name || '').localeCompare(y.name || '', 'ar'));
}
function assetLabel(a) {
  const age = a.supplyDate ? ` · عمره ${(-daysUntil(a.supplyDate) / 365.25).toFixed(1)} سنة` : '';
  return `${a.name}${a.tag ? ' · ' + a.tag : ''}${age}`;
}

// لقطة ثابتة من السطر تُحفظ في السجل (لا تتغير لو تغيّر الكتالوج لاحقًا)
function snapshot() {
  return {
    ref: draft.ref, date: today(), center: draft.center, requester: draft.requester,
    lines: draft.lines.map(l => { const it = byId.get(l.id); return { name: it.ar, en: it.en, group: it.group || it.section, spec: it.spec, price: it.price, qty: Number(l.qty) || 1, reason: l.reason, replacesLabel: l.replacesLabel || '', note: l.note || '' }; }),
  };
}
function ensureSaved() {
  if (!draft.ref) draft.ref = newRef();
  const hist = load(HIST, []).filter(x => x.ref !== draft.ref);
  hist.unshift(snapshot()); save(HIST, hist); persist();
  return hist[0];
}

const entryTotal = e => e.lines.reduce((t, l) => t + (l.price || 0) * l.qty, 0);
const lineText = l => `${l.qty} × ${l.name} — ${l.reason}${l.replacesLabel ? ` (يحل محل: ${l.replacesLabel})` : ''}${l.note ? ` — ${l.note}` : ''}`;

function pdf(e, withSpec) {
  showReport({
    title: 'طلب تجهيزات', subtitle: e.center, ref: e.ref,
    sections: [
      { heading: 'بيانات الطلب', rows: [['المركز الصحي', e.center], ['تاريخ الطلب', e.date], ['مقدّم الطلب', e.requester], ['عدد البنود', e.lines.length], ['إجمالي التقدير التقريبي', money(entryTotal(e))]] },
      { heading: 'البنود المطلوبة', rows: e.lines.map((l, i) => [`${i + 1}. ${l.name}`, [
        `العدد: ${l.qty}`, `السبب: ${l.reason}`, l.replacesLabel ? `يحل محل: ${l.replacesLabel}` : '', l.note ? `ملاحظة: ${l.note}` : '',
        l.price ? `التقدير: ${money(l.price * l.qty)} (${money(l.price)} للوحدة)` : '', withSpec && l.spec ? `المواصفة: ${l.spec}` : ''].filter(Boolean).join('\n')]) },
    ],
    signatures: ['مقدّم الطلب', 'مدير المركز الصحي', 'مهندس الأجهزة الطبية'],
  });
}

function mail(e) {
  const to = mailCfg().requestsTo;
  if (!to) return toast('أضف بريد الجهة المختصة من «✉️ إعدادات الإيميل» في تبويب الأجهزة', 6000);
  const head = [`طلب تجهيزات رقم ${e.ref}`, `المركز: ${e.center}`, `التاريخ: ${e.date}`, e.requester ? `مقدّم الطلب: ${e.requester}` : null, `عدد البنود: ${e.lines.length} — الإجمالي التقريبي: ${money(entryTotal(e))}`, ''].filter(x => x !== null);
  const foot = ['', 'يُرجى مراجعة ملف PDF المرفق للمواصفات والتفاصيل (يُرفق يدويًا قبل الإرسال).', 'أُرسل من نظام «أدوات الهندسة الطبية».'];
  const full = [...head, ...e.lines.map((l, i) => `${i + 1}. ${lineText(l)}`), ...foot].join('\r\n');
  const short = [...head, ...e.lines.slice(0, 8).map((l, i) => `${i + 1}. ${l.qty} × ${l.name} — ${l.reason}`), e.lines.length > 8 ? `... و${e.lines.length - 8} بنود أخرى (التفاصيل في ملف PDF المرفق)` : '', ...foot].join('\r\n');
  const cut = openMail({ to, cc: mailCfg().managers[e.center] || '', subject: `طلب تجهيزات - ${e.center} - ${e.ref}`, body: full, shortBody: short });
  toast(cut ? 'الطلب طويل: اختُصر نص الرسالة، أرفق ملف PDF بالتفاصيل' : 'ارفق ملف PDF قبل الإرسال إن رغبت', 5000);
}

export const requestsModule = {
  id: 'requests',
  title: 'الطلبات',
  icon: '🧾',
  render(root) { renderCatalog(root); },
};

/* ---------- الكتالوج ---------- */
async function renderCatalog(root) {
  const centers = [...new Set((await db.all('assets')).map(a => a.center).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
  const center = h('input', { list: 'dl-rc', placeholder: 'المركز الصحي *', value: draft.center });
  const requester = h('input', { placeholder: 'اسم مقدّم الطلب', value: draft.requester });
  center.onchange = () => { draft.center = center.value.trim(); persist(); };
  requester.onchange = () => { draft.requester = requester.value.trim(); persist(); };
  const search = h('input', { type: 'search', placeholder: 'ابحث في الكتالوج (عربي أو إنجليزي)', value: ui.q });
  const secSel = h('select', {}, h('option', { value: '' }, 'كل الأقسام'), ...SECTIONS.map(s => h('option', { value: s }, s)));
  const grpSel = h('select');
  const list = h('div');
  const bar = h('div', { style: 'position:sticky;top:58px;z-index:4;margin:8px 0' });
  secSel.value = ui.section;

  const fillGroups = () => {
    const gs = [...new Set(items.filter(i => !ui.section || i.section === ui.section).map(i => i.group).filter(Boolean))];
    grpSel.replaceChildren(h('option', { value: '' }, 'كل المجموعات'), ...gs.map(g => h('option', { value: g }, g)));
    if (!gs.includes(ui.group)) ui.group = '';
    grpSel.value = ui.group;
  };

  const drawBar = () => bar.replaceChildren(h('button', { class: 'btn', style: 'width:100%', onclick: () => renderReview(root) },
    `🧾 مراجعة الطلب (${draft.lines.length} بند${draft.lines.length ? ' · ' + money(total()) : ''})`));

  const draw = () => {
    const q = ui.q.trim().toLowerCase();
    const rows = items.filter(i => (!ui.section || i.section === ui.section) && (!ui.group || i.group === ui.group) &&
      (!q || (i.ar + ' ' + i.en + ' ' + i.group).toLowerCase().includes(q)));
    list.replaceChildren(...rows.map(i => {
      const inDraft = !!lineOf(i.id);
      const det = h('details', { style: 'margin-top:6px' }, h('summary', { class: 'muted', style: 'cursor:pointer' }, 'المواصفة الاسترشادية'), h('div', { class: 'muted', style: 'margin-top:4px' }, i.spec));
      return h('div', { class: 'card' },
        h('div', { class: 'row between' }, h('b', {}, i.ar), inDraft ? h('span', { class: 'badge ok' }, 'في الطلب') : null),
        h('div', { class: 'muted' }, [i.en, i.group || i.section, i.price ? 'تقريبًا ' + money(i.price) : ''].filter(Boolean).join(' · ')),
        i.spec ? det : null,
        h('div', { class: 'row', style: 'margin-top:8px' },
          inDraft
            ? h('button', { class: 'btn alt', onclick: () => { draft.lines = draft.lines.filter(l => l.id !== i.id); persist(); draw(); drawBar(); } }, 'إزالة من الطلب')
            : h('button', { class: 'btn', onclick: () => { draft.lines.push({ id: i.id, qty: 1, reason: REASONS[0] }); persist(); draw(); drawBar(); } }, '➕ إضافة للطلب')));
    }));
    if (!rows.length) list.append(h('p', { class: 'muted' }, 'لا نتائج.'));
  };

  secSel.onchange = () => { ui.section = secSel.value; fillGroups(); draw(); };
  grpSel.onchange = () => { ui.group = grpSel.value; draw(); };
  search.oninput = () => { ui.q = search.value; draw(); };

  root.replaceChildren(
    h('h2', {}, '🧾 طلب تجهيزات'),
    h('datalist', { id: 'dl-rc' }, ...centers.map(c => h('option', { value: c }))),
    h('div', { class: 'notice' }, 'اختر من الكتالوج المعتمد ما يحتاجه المركز، سواء كان جديدًا أو بديلًا عن جهاز متهالك أو للتغيير. لا يقارن البرنامج بما هو موجود؛ القرار لمدير المركز.'),
    h('div', { class: 'grid2' }, center, requester),
    bar, search,
    h('div', { class: 'grid2', style: 'margin-top:8px' }, secSel, grpSel),
    h('div', { style: 'height:10px' }), list,
    h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn alt', onclick: () => renderHistory(root) }, '📂 الطلبات السابقة')));
  fillGroups(); drawBar(); draw();
}

/* ---------- مراجعة الطلب ---------- */
async function renderReview(root) {
  if (!draft.lines.length) return toast('لم تختر أي بند بعد');
  const assets = draft.center ? await centerAssets(draft.center) : [];
  const specChk = h('input', { type: 'checkbox' }); specChk.checked = true;
  const totalEl = h('b');
  const upd = () => { totalEl.textContent = money(total()) || '0 ريال'; };

  const card = l => {
    const it = byId.get(l.id);
    const qty = h('input', { type: 'number', min: 1, step: 1, inputmode: 'numeric', value: l.qty });
    qty.oninput = () => { l.qty = Math.max(1, Math.floor(Number(qty.value) || 1)); persist(); upd(); };
    const reason = h('select', {}, ...REASONS.map(r => h('option', { value: r }, r))); reason.value = l.reason;
    const note = h('input', { placeholder: 'ملاحظة (اختياري)', value: l.note || '' });
    note.oninput = () => { l.note = note.value.trim(); persist(); };
    const words = it.ar.split(/\s+/).filter(w => w.length > 2);
    const near = assets.filter(a => words.some(w => (a.name || '').includes(w)));
    const pool = near.length ? near : assets;
    const link = h('select', {}, h('option', { value: '' }, assets.length ? 'ربط بجهاز موجود (اختياري)' : 'اختر المركز أولًا لربط جهاز'),
      ...pool.map(a => h('option', { value: String(a.id) }, assetLabel(a))));
    link.value = l.replacesId ? String(l.replacesId) : '';
    link.onchange = () => {
      const a = assets.find(x => String(x.id) === link.value);
      l.replacesId = a ? a.id : undefined; l.replacesLabel = a ? assetLabel(a) : ''; persist();
    };
    const linkBox = h('div', { style: 'margin-top:6px' }, link);
    const sync = () => { linkBox.style.display = NEEDS_LINK.has(reason.value) ? '' : 'none'; };
    reason.onchange = () => { l.reason = reason.value; if (!NEEDS_LINK.has(l.reason)) { l.replacesId = undefined; l.replacesLabel = ''; link.value = ''; } persist(); sync(); };
    sync();
    return h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('b', {}, it.ar), h('button', { class: 'btn alt', style: 'padding:2px 10px', onclick: () => { draft.lines = draft.lines.filter(x => x !== l); persist(); draft.lines.length ? renderReview(root) : renderCatalog(root); } }, 'إزالة')),
      h('div', { class: 'muted' }, [it.en, it.price ? money(it.price) + ' للوحدة' : ''].filter(Boolean).join(' · ')),
      h('div', { class: 'grid2', style: 'margin-top:6px' }, h('div', {}, h('label', {}, 'العدد'), qty), h('div', {}, h('label', {}, 'السبب'), reason)),
      linkBox, h('div', { style: 'margin-top:6px' }, note));
  };

  const act = fn => () => {
    if (!draft.center) return toast('اكتب اسم المركز الصحي أولًا (في صفحة الكتالوج)', 4000);
    const e = ensureSaved(); fn(e);
  };

  root.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'btn alt', onclick: () => renderCatalog(root) }, '→ رجوع للكتالوج')),
    h('h2', {}, `مراجعة الطلب — ${draft.center || 'المركز غير محدد'}`),
    ...draft.lines.map(card),
    h('div', { class: 'card' }, h('div', { class: 'row between' }, h('span', {}, 'الإجمالي التقريبي'), totalEl),
      h('label', { class: 'row', style: 'margin-top:8px' }, specChk, 'إدراج المواصفات في ملف PDF')),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: act(e => pdf(e, specChk.checked)) }, '📄 PDF'),
      h('button', { class: 'btn', onclick: act(e => mail(e)) }, '✉️ إرسال بالإيميل'),
      h('button', { class: 'btn alt', onclick: act(() => toast('حُفظ الطلب ' + draft.ref)) }, '💾 حفظ في السجل')),
    h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'btn danger', onclick: () => { if (!confirm('بدء طلب جديد؟ (الطلب المحفوظ يبقى في السجل)')) return; draft = { center: draft.center, requester: draft.requester, lines: [], ref: '' }; persist(); renderCatalog(root); } }, 'طلب جديد')));
  upd();
}

/* ---------- الطلبات السابقة ---------- */
function renderHistory(root) {
  const hist = load(HIST, []);
  root.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'btn alt', onclick: () => renderCatalog(root) }, '→ رجوع')),
    h('h2', {}, `الطلبات السابقة (${hist.length})`),
    ...hist.map(e => h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('b', {}, e.ref), h('span', { class: 'muted' }, e.date)),
      h('div', { class: 'muted' }, `${e.center} · ${e.lines.length} بند · ${money(entryTotal(e))}`),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'btn alt', onclick: () => pdf(e, true) }, '📄 PDF'),
        h('button', { class: 'btn alt', onclick: () => mail(e) }, '✉️ إيميل'),
        h('button', {
          class: 'btn alt', onclick: () => {
            if (!confirm('نسخ هذا الطلب كمسودة جديدة؟ (تُستبدل المسودة الحالية)')) return;
            const nameToId = new Map(items.map(i => [i.ar, i.id]));
            draft = { center: e.center, requester: e.requester, ref: '', lines: e.lines.filter(l => nameToId.has(l.name)).map(l => ({ id: nameToId.get(l.name), qty: l.qty, reason: l.reason, replacesLabel: l.replacesLabel, note: l.note })) };
            persist(); renderCatalog(root);
          },
        }, 'نسخ كطلب جديد'),
        h('button', { class: 'btn alt', onclick: () => { if (!confirm('حذف الطلب من السجل؟')) return; save(HIST, hist.filter(x => x.ref !== e.ref)); renderHistory(root); } }, 'حذف')))),
    hist.length ? null : h('p', { class: 'muted' }, 'لا توجد طلبات محفوظة بعد.'));
}
