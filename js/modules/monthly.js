// التقرير الشهري: عدد بلاغات الأعطال المرفوعة في الشهر مقارنةً بالشهر السابق، لمركز أو لكل المراكز.
// البلاغ = سجل من نوع «بلاغ عطل / أمر عمل» تاريخه ضمن الشهر. يُصدَّر PDF ويُرسَل ملخصه بالإيميل لمدير المركز.
import { db } from '../db.js';
import { h, toast, today } from '../util.js';
import { money } from '../events.js';
import { showReport } from '../report.js';
import { mailCfg, openMail } from '../mail.js';

const prevYM = ym => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const label = ym => { const [y, m] = ym.split('-'); return `${MONTHS[+m - 1]} ${y}`; };
const uniq = arr => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
const num = v => Number(v) || 0;
const ui = { center: '', ym: today().slice(0, 7) };

export function monthlyData(assets, logs, center, ym) {
  const inC = new Map(assets.filter(a => !center || a.center === center).map(a => [a.id, a]));
  const wos = logs.filter(l => l.type === 'wo' && inC.has(l.assetId));
  const inMonth = wos.filter(l => (l.date || '').startsWith(ym));
  const prev = wos.filter(l => (l.date || '').startsWith(prevYM(ym)));
  const closedInMonth = wos.filter(l => l.status === 'مغلق' && (l.closeDate || '').startsWith(ym));
  const perAsset = new Map();
  for (const l of inMonth) perAsset.set(l.assetId, (perAsset.get(l.assetId) || 0) + 1);
  const top = [...perAsset.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([id, n]) => ({ a: inC.get(id), n }));
  const byCenter = uniq([...inC.values()].map(a => a.center)).map(c => {
    const f = l => inC.get(l.assetId).center === c;
    return { center: c, n: inMonth.filter(f).length, prev: prev.filter(f).length };
  }).filter(r => r.n || r.prev);
  return {
    n: inMonth.length, prev: prev.length, closed: closedInMonth.length,
    stillOpen: inMonth.filter(l => l.status !== 'مغلق').length,
    cost: closedInMonth.reduce((t, l) => t + num(l.cost), 0),
    top, byCenter, list: inMonth.sort((x, y) => x.date.localeCompare(y.date)).map(l => ({ l, a: inC.get(l.assetId) })),
  };
}
const diffText = (n, p) => (p === 0 ? (n ? `زيادة (لا بلاغات في الشهر السابق)` : 'لا تغيير') : n === p ? 'لا تغيير' : `${n > p ? 'زيادة' : 'انخفاض'} ${Math.abs(n - p)} بلاغ (${Math.round(Math.abs(n - p) / p * 100)}%)`);

export async function renderMonthly(root, back) {
  const assets = await db.all('assets'), logs = await db.all('logs');
  const centerSel = h('select', {}, h('option', { value: '' }, 'كل المراكز'), ...uniq(assets.map(a => a.center)).map(c => h('option', { value: c }, c)));
  centerSel.value = ui.center;
  const month = h('input', { type: 'month', value: ui.ym });
  const body = h('div');

  const draw = () => {
    const d = monthlyData(assets, logs, ui.center, ui.ym);
    const scope = ui.center || 'كل المراكز';
    const stat = (n, t) => h('div', {}, h('b', {}, n), t);
    const parts = [
      h('div', { class: 'stats' }, stat(d.n, 'بلاغ هذا الشهر'), stat(d.prev, 'الشهر السابق'), stat(d.closed, 'أُغلق هذا الشهر')),
      h('div', { class: 'card', style: 'margin-top:8px' }, h('b', {}, 'المقارنة بـ ' + label(prevYM(ui.ym)) + ': '), diffText(d.n, d.prev)),
      h('div', { class: 'muted' }, `بلاغات الشهر التي ما زالت مفتوحة: ${d.stillOpen} · تكلفة الإصلاحات المغلقة: ${money(d.cost) || '0 ريال'}`),
    ];
    if (!ui.center && d.byCenter.length) parts.push(h('h3', {}, 'حسب المركز'), h('div', { style: 'overflow-x:auto' }, h('table', { class: 'tbl' },
      h('tr', {}, ...['المركز', 'هذا الشهر', 'السابق', 'التغيّر'].map(t => h('th', {}, t))),
      ...d.byCenter.sort((x, y) => y.n - x.n).map(r => h('tr', {}, h('td', {}, r.center), h('td', {}, r.n), h('td', {}, r.prev), h('td', {}, r.n - r.prev > 0 ? '+' + (r.n - r.prev) : r.n - r.prev))))));
    if (d.top.length) parts.push(h('h3', {}, 'الأجهزة الأكثر بلاغات هذا الشهر'), ...d.top.map(t => h('div', {}, `${t.a.name}${t.a.tag ? ' · ' + t.a.tag : ''} — ${t.n}`)));
    parts.push(h('h3', {}, `بلاغات الشهر (${d.list.length})`),
      ...d.list.map(({ l, a }) => h('div', { class: 'card' }, h('div', { class: 'row between' }, h('b', {}, a.name), h('span', { class: 'muted' }, l.date)),
        h('div', { class: 'muted' }, [a.center, a.department].filter(Boolean).join(' · ')), h('div', {}, l.notes),
        h('span', { class: 'badge ' + (l.status === 'مغلق' ? 'ok' : 'warn') }, l.status === 'مغلق' ? 'مغلق' : 'مفتوح'))),
      d.list.length ? null : h('p', { class: 'muted' }, 'لا بلاغات في هذا الشهر.'),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn', onclick: () => pdf(d, scope) }, '📄 PDF'),
        h('button', { class: 'btn', onclick: () => mail(d, scope) }, '✉️ إرسال لمدير المركز')));
    body.replaceChildren(...parts.filter(Boolean));
  };

  const pdf = (d, scope) => showReport({
    title: 'التقرير الشهري لبلاغات الأعطال', subtitle: `${scope} — ${label(ui.ym)}`, ref: 'MR-' + ui.ym,
    sections: [
      { heading: 'الملخص', rows: [['عدد البلاغات', d.n], ['الشهر السابق (' + label(prevYM(ui.ym)) + ')', d.prev], ['المقارنة', diffText(d.n, d.prev)], ['بلاغات أُغلقت هذا الشهر', d.closed], ['بلاغات الشهر المفتوحة', d.stillOpen], ['تكلفة الإصلاحات المغلقة', money(d.cost) || '0 ريال']] },
      ...(!ui.center && d.byCenter.length ? [{ heading: 'حسب المركز', rows: d.byCenter.map(r => [r.center, `${r.n} (السابق ${r.prev})`]) }] : []),
      { heading: 'الأجهزة الأكثر بلاغات', rows: d.top.map((t, i) => [`${i + 1}. ${t.a.name}${t.a.tag ? ' · ' + t.a.tag : ''}`, t.n + ' بلاغ']) },
      { heading: 'تفاصيل البلاغات', rows: d.list.map(({ l, a }, i) => [`${i + 1}. ${l.date} — ${a.name}${ui.center ? '' : ' — ' + a.center}`, `${l.notes}\n(${l.status === 'مغلق' ? 'مغلق' + (l.closeDate ? ' ' + l.closeDate : '') : 'مفتوح'})`]) },
    ],
    signatures: ['مهندس الأجهزة الطبية', 'مدير المركز الصحي'],
  });

  const mail = (d, scope) => {
    if (!ui.center) return toast('اختر مركزًا محددًا لإرسال تقريره لمديره', 4000);
    const cfg = mailCfg(), to = cfg.managers[ui.center];
    if (!to) return toast(`لم يُسجَّل بريد مدير «${ui.center}» — أضفه من «☰ القائمة ← إعدادات الإيميل»`, 6000);
    const lines = [`التقرير الشهري لبلاغات الأعطال — ${ui.center}`, `الشهر: ${label(ui.ym)}`, '',
      `عدد البلاغات: ${d.n}`, `الشهر السابق (${label(prevYM(ui.ym))}): ${d.prev}`, `المقارنة: ${diffText(d.n, d.prev)}`,
      `أُغلق هذا الشهر: ${d.closed} · ما زال مفتوحًا من بلاغات الشهر: ${d.stillOpen}`, `تكلفة الإصلاحات المغلقة: ${money(d.cost) || '0 ريال'}`,
      ...(d.top.length ? ['', 'الأجهزة الأكثر بلاغات:', ...d.top.map((t, i) => `${i + 1}. ${t.a.name} — ${t.n}`)] : []),
      '', 'التفاصيل في ملف PDF المرفق (يُرفق يدويًا قبل الإرسال).', 'أُرسل من نظام «أدوات الهندسة الطبية».'];
    openMail({ to, cc: cfg.maint, subject: `التقرير الشهري للبلاغات - ${ui.center} - ${label(ui.ym)}`, body: lines.join('\r\n') });
    toast('أرفق ملف PDF قبل الإرسال إن رغبت', 4000);
  };

  centerSel.onchange = () => { ui.center = centerSel.value; draw(); };
  month.onchange = () => { if (month.value) { ui.ym = month.value; draw(); } };
  root.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'btn alt', onclick: back }, '→ رجوع للمؤشرات')),
    h('h2', {}, '📅 التقرير الشهري'),
    h('div', { class: 'grid2' }, centerSel, month), h('div', { style: 'height:10px' }), body);
  draw();
}
