// وحدة المؤشرات: الأجهزة الأكثر تعطلاً وتكلفةً والأقل أعطالاً، لكل مركز أو لكل المراكز (بعد «دمج نسخة مركز»).
// العطل = بلاغ عطل (wo) أو صيانة تصحيحية (cm) ضمن الفترة المختارة. تكلفة الأعطال = مجموع التكلفة المسجّلة على هذين النوعين.
import { db } from '../db.js';
import { h, today, addMonths } from '../util.js';
import { money } from '../events.js';
import { showReport } from '../report.js';
import { renderMonthly } from './monthly.js';

const ui = { center: '', months: 12, by: 'asset' };
const TOP = 10;
const SINGLE_RATIO = 0.3;      // عطل واحد تكلفته ≥ 30% من سعر الجهاز يُعلَّم «مرتفعة»
const MIN_TYPE = 3;            // أقل عدد أجهزة للصنف ليدخل في ترتيب «الأقل أعطالاً»
const PERIODS = [[0, 'كل الفترة'], [12, 'آخر 12 شهرًا'], [6, 'آخر 6 أشهر'], [3, 'آخر 3 أشهر'], [1, 'آخر شهر']];

const uniq = arr => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
const num = v => Number(v) || 0;
const fmt = v => (v ? Number(v).toLocaleString('en-US') : '0');
const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);

export async function computeIndicators(assets, logs, { center = '', months = 0 } = {}) {
  const from = months ? addMonths(today(), -months) : '';
  const inCenter = assets.filter(a => !center || a.center === center);
  const ids = new Set(inCenter.map(a => a.id));
  const per = new Map(inCenter.map(a => [a.id, { a, n: 0, cost: 0 }]));
  let openWO = 0;
  for (const l of logs) {
    if (!ids.has(l.assetId)) continue;
    if (l.type === 'wo' && l.status !== 'مغلق') openWO++;
    if ((l.type !== 'wo' && l.type !== 'cm') || (from && l.date < from)) continue;
    const e = per.get(l.assetId); e.n++; e.cost += num(l.cost);
  }
  const rows = [...per.values()];
  const active = rows.filter(r => r.a.status !== 'مكهّن');

  // حسب الصنف
  const types = new Map();
  for (const r of rows) {
    const k = r.a.name || '—';
    const t = types.get(k) || { name: k, devices: 0, n: 0, cost: 0 };
    if (r.a.status !== 'مكهّن') t.devices++;
    t.n += r.n; t.cost += r.cost;
    types.set(k, t);
  }
  const typeRows = [...types.values()].filter(t => t.devices > 0);
  typeRows.forEach(t => { t.rate = t.n / t.devices; });

  // حسب المركز
  const centers = uniq(assets.map(a => a.center)).map(c => {
    const rs = rows.filter(r => r.a.center === c);
    return { center: c, devices: rs.filter(r => r.a.status !== 'مكهّن').length, n: rs.reduce((t, r) => t + r.n, 0), cost: rs.reduce((t, r) => t + r.cost, 0) };
  }).filter(c => c.devices || c.n);

  const byN = (x, y) => y.n - x.n || y.cost - x.cost;
  return {
    from, devices: active.length,
    faults: rows.reduce((t, r) => t + r.n, 0), cost: rows.reduce((t, r) => t + r.cost, 0),
    faulty: rows.filter(r => r.n > 0).length, noFault: active.filter(r => r.n === 0).length, openWO,
    centers,
    mostAsset: rows.filter(r => r.n > 0).sort(byN).slice(0, TOP),
    mostType: typeRows.filter(t => t.n > 0).sort((x, y) => y.n - x.n || y.cost - x.cost).slice(0, TOP),
    costAsset: rows.filter(r => r.cost > 0).sort((x, y) => y.cost - x.cost).slice(0, TOP),
    single: rows.filter(r => r.n === 1 && r.cost > 0).sort((x, y) => y.cost - x.cost).slice(0, TOP)
      .map(r => ({ ...r, ratio: r.a.price ? r.cost / num(r.a.price) : null })),
    leastType: typeRows.filter(t => t.devices >= MIN_TYPE).sort((x, y) => x.rate - y.rate || y.devices - x.devices).slice(0, TOP),
  };
}

const table = (head, rows) => h('div', { style: 'overflow-x:auto' }, h('table', { class: 'tbl' },
  h('tr', {}, ...head.map(t => h('th', {}, t))),
  ...rows.map(r => h('tr', {}, ...r.map(c => h('td', {}, c))))));

const nameOf = r => (r.a.name || '—') + (r.a.status === 'مكهّن' ? ' (مكهّن)' : '');
const where = r => [r.a.center, r.a.department].filter(Boolean).join(' · ');

export const indicatorsModule = {
  id: 'indicators',
  title: 'المؤشرات',
  icon: '📊',
  async render(root) {
    const assets = await db.all('assets'), logs = await db.all('logs');
    if (!assets.length) { root.replaceChildren(h('h2', {}, '📊 المؤشرات'), h('p', { class: 'muted' }, 'لا توجد بيانات بعد. أضف أجهزة وسجّل بلاغات لتظهر المؤشرات.')); return; }

    const centerSel = h('select', {}, h('option', { value: '' }, 'كل المراكز'), ...uniq(assets.map(a => a.center)).map(c => h('option', { value: c }, c)));
    centerSel.value = ui.center;
    const perSel = h('select', {}, ...PERIODS.map(([v, t]) => h('option', { value: v }, t)));
    perSel.value = String(ui.months);
    const bySel = h('select', {}, h('option', { value: 'asset' }, 'ترتيب حسب الجهاز'), h('option', { value: 'type' }, 'ترتيب حسب الصنف'));
    bySel.value = ui.by;
    const body = h('div');
    let last = null;

    const draw = async () => {
      const d = last = await computeIndicators(assets, logs, ui);
      const scope = ui.center || 'كل المراكز', per = PERIODS.find(p => p[0] === ui.months)[1];
      const stat = (n, t) => h('div', {}, h('b', {}, n), t);
      const parts = [
        h('div', { class: 'stats' }, stat(d.devices, 'جهاز'), stat(d.faults, 'عطل/بلاغ'), stat(fmt(d.cost), 'تكلفة الأعطال (ريال)')),
        h('div', { class: 'stats', style: 'margin-top:8px' }, stat(d.faulty, 'جهاز تعطّل'), stat(d.noFault, 'جهاز بلا أعطال'), stat(d.openWO, 'بلاغ مفتوح')),
      ];

      if (!ui.center && d.centers.length > 1) {
        parts.push(h('h3', {}, 'مقارنة المراكز'),
          table(['المركز', 'الأجهزة', 'الأعطال', 'التكلفة', 'أعطال/جهاز'],
            [...d.centers].sort((x, y) => y.n - x.n).map(c => [c.center, c.devices, c.n, fmt(c.cost), c.devices ? (c.n / c.devices).toFixed(2) : '—'])));
      }

      if (ui.by === 'asset') {
        parts.push(h('h3', {}, '🔧 الأجهزة الأكثر تعطلاً (بالعدد)'),
          d.mostAsset.length ? table(['الجهاز', 'المركز / القسم', 'الأعطال', 'التكلفة'], d.mostAsset.map(r => [nameOf(r), where(r), r.n, fmt(r.cost)])) : h('p', { class: 'muted' }, 'لا أعطال مسجّلة في هذه الفترة.'));
      } else {
        parts.push(h('h3', {}, '🔧 الأصناف الأكثر تعطلاً'),
          d.mostType.length ? table(['الصنف', 'عدد الأجهزة', 'الأعطال', 'أعطال/جهاز', 'التكلفة'], d.mostType.map(t => [t.name, t.devices, t.n, t.rate.toFixed(2), fmt(t.cost)])) : h('p', { class: 'muted' }, 'لا أعطال مسجّلة في هذه الفترة.'));
      }

      parts.push(h('h3', {}, '💰 الأجهزة الأعلى تكلفة أعطال'),
        d.costAsset.length ? table(['الجهاز', 'المركز / القسم', 'التكلفة', 'الأعطال', 'من سعر الجهاز'],
          d.costAsset.map(r => [nameOf(r), where(r), fmt(r.cost), r.n, r.a.price ? pct(r.cost, num(r.a.price)) + '%' : '—'])) : h('p', { class: 'muted' }, 'لا تكاليف مسجّلة. سجّل التكلفة عند إغلاق البلاغ ليظهر هذا المؤشر.'));

      parts.push(h('h3', {}, '⚠️ عطل واحد بتكلفة مرتفعة'),
        h('div', { class: 'muted' }, `أجهزة تعطلت مرة واحدة فقط وكلّف إصلاحها أكثر؛ تُعلَّم 🔴 إن بلغت ${SINGLE_RATIO * 100}% أو أكثر من سعر الجهاز.`),
        d.single.length ? table(['الجهاز', 'المركز / القسم', 'تكلفة العطل', 'من سعر الجهاز'],
          d.single.map(r => [(r.ratio != null && r.ratio >= SINGLE_RATIO ? '🔴 ' : '') + nameOf(r), where(r), fmt(r.cost), r.ratio != null ? Math.round(r.ratio * 100) + '%' : 'السعر غير مسجّل'])) : h('p', { class: 'muted' }, 'لا يوجد.'));

      parts.push(h('h3', {}, '✅ الأصناف الأقل أعطالاً'),
        h('div', { class: 'muted' }, `الأصناف التي لا يقل عدد أجهزتها عن ${MIN_TYPE}، مرتبة بمتوسط الأعطال لكل جهاز. ${d.noFault} جهاز (${pct(d.noFault, d.devices)}%) بلا أي عطل في الفترة.`),
        d.leastType.length ? table(['الصنف', 'عدد الأجهزة', 'الأعطال', 'أعطال/جهاز'], d.leastType.map(t => [t.name, t.devices, t.n, t.rate.toFixed(2)])) : h('p', { class: 'muted' }, 'لا توجد أصناف بعدد كافٍ.'));

      parts.push(h('div', { class: 'row', style: 'margin-top:14px' },
        h('button', { class: 'btn alt', onclick: () => exportPDF(d, scope, per) }, '📄 تقرير PDF')),
        h('div', { class: 'notice' }, 'العطل = بلاغ عطل أو صيانة تصحيحية. تعتمد الأرقام على ما سُجِّل في هذا الجهاز؛ لرؤية كل المراكز ادمج نسخها من «دمج نسخة مركز».'));
      body.replaceChildren(...parts);
    };

    const exportPDF = (d, scope, per) => {
      const list = (arr, f) => arr.map((x, i) => [`${i + 1}. ${f.name(x)}`, f.val(x)]);
      showReport({
        title: 'تقرير مؤشرات الأعطال والتكلفة', subtitle: `${scope} — ${per}`, ref: 'KPI-' + today(),
        sections: [
          { heading: 'ملخص', rows: [['عدد الأجهزة', d.devices], ['عدد الأعطال والبلاغات', d.faults], ['تكلفة الأعطال', money(d.cost) || '0 ريال'], ['أجهزة بلا أعطال', `${d.noFault} (${pct(d.noFault, d.devices)}%)`], ['بلاغات مفتوحة', d.openWO]] },
          ...(!ui.center && d.centers.length > 1 ? [{ heading: 'مقارنة المراكز', rows: [...d.centers].sort((x, y) => y.n - x.n).map(c => [c.center, `${c.n} عطل · ${c.devices} جهاز · ${fmt(c.cost)} ريال`]) }] : []),
          { heading: ui.by === 'asset' ? 'الأجهزة الأكثر تعطلاً' : 'الأصناف الأكثر تعطلاً',
            rows: ui.by === 'asset' ? list(d.mostAsset, { name: r => `${nameOf(r)} — ${where(r)}`, val: r => `${r.n} عطل · ${fmt(r.cost)} ريال` })
              : list(d.mostType, { name: t => t.name, val: t => `${t.n} عطل على ${t.devices} جهاز · ${fmt(t.cost)} ريال` }) },
          { heading: 'الأعلى تكلفة أعطال', rows: list(d.costAsset, { name: r => `${nameOf(r)} — ${where(r)}`, val: r => `${fmt(r.cost)} ريال · ${r.n} عطل${r.a.price ? ' · ' + pct(r.cost, num(r.a.price)) + '% من السعر' : ''}` }) },
          { heading: 'عطل واحد بتكلفة مرتفعة', rows: list(d.single, { name: r => `${nameOf(r)} — ${where(r)}`, val: r => `${fmt(r.cost)} ريال${r.ratio != null ? ' · ' + Math.round(r.ratio * 100) + '% من السعر' : ''}` }) },
          { heading: 'الأصناف الأقل أعطالاً', rows: list(d.leastType, { name: t => t.name, val: t => `${t.n} عطل على ${t.devices} جهاز` }) },
        ],
        signatures: ['مهندس الأجهزة الطبية', 'مدير المركز الصحي'],
      });
    };

    centerSel.onchange = () => { ui.center = centerSel.value; draw(); };
    perSel.onchange = () => { ui.months = Number(perSel.value); draw(); };
    bySel.onchange = () => { ui.by = bySel.value; draw(); };
    root.replaceChildren(h('div', { class: 'row between' }, h('h2', { style: 'margin:6px 0' }, '📊 المؤشرات'), h('button', { class: 'btn alt', onclick: () => renderMonthly(root, () => indicatorsModule.render(root)) }, '📅 التقرير الشهري')), h('div', { class: 'grid2' }, centerSel, perSel), h('div', { style: 'margin-top:8px' }, bySel), h('div', { style: 'height:10px' }), body);
    await draw();
  },
};
