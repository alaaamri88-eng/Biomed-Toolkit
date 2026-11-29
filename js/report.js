// تقارير قابلة للطباعة / الحفظ كـ PDF بدون مكتبات.
// تُعرض فوق الصفحة، ثم يطبعها المتصفح (خيار «حفظ كـ PDF» من نافذة الطباعة). العربية تظهر بشكل صحيح لأنها نص عادي.
import { h } from './util.js';

const CSS = `
#report-overlay{position:fixed;inset:0;z-index:1000;background:#e9eef0;overflow:auto;color:#000;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;direction:rtl}
#report-overlay .rp-bar{position:sticky;top:0;background:#0b5d6b;color:#fff;padding:10px 14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#report-overlay .rp-bar button{background:#fff;color:#0b5d6b;border:0;border-radius:8px;padding:9px 14px;font:inherit;cursor:pointer}
#report-overlay .rp-bar span{font-size:13px;opacity:.9;flex:1 1 220px}
#report-overlay .rp-page{background:#fff;max-width:794px;margin:14px auto;padding:28px 30px;box-shadow:0 2px 10px #0003;color:#000}
.rp-head{display:flex;justify-content:space-between;gap:16px;border-bottom:3px solid #0b5d6b;padding-bottom:10px;margin-bottom:14px}
.rp-head h1{margin:0 0 4px;font-size:22px;color:#0b5d6b}
.rp-head .sub{font-size:14px;color:#333}
.rp-head .meta{font-size:13px;text-align:left;color:#333;white-space:nowrap}
.rp-page h2{font-size:15px;margin:16px 0 6px;color:#0b5d6b;border-inline-start:4px solid #0b5d6b;padding-inline-start:8px}
.rp-page table{width:100%;border-collapse:collapse;font-size:14px}
.rp-page td{border:1px solid #bbb;padding:6px 9px;vertical-align:top}
.rp-page td.k{width:27%;background:#f1f5f6;font-weight:600}
.rp-page td.v{white-space:pre-wrap;word-break:break-word}
.rp-sign{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:14px;margin-top:34px}
.rp-sign div{border-top:1px solid #000;padding-top:6px;text-align:center;font-size:13px;min-height:54px}
.rp-foot{margin-top:22px;font-size:11px;color:#666;border-top:1px solid #ddd;padding-top:6px}
@media print{
  body>*:not(#report-overlay){display:none!important}
  #report-overlay{position:static!important;background:#fff!important;overflow:visible!important}
  #report-overlay .rp-bar{display:none!important}
  #report-overlay .rp-page{box-shadow:none!important;margin:0!important;max-width:none!important;padding:0!important}
  @page{size:A4;margin:14mm}
}`;

let styled = false;

// config = { title, subtitle, ref, sections: [{heading, rows: [[label, value], ...]}], signatures: ['...'] }
export function showReport(config) {
  if (!styled) { document.head.append(h('style', {}, CSS)); styled = true; }
  document.getElementById('report-overlay')?.remove();

  const { title, subtitle, ref, sections = [], signatures = [] } = config;
  const now = new Date();
  const stamp = now.toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });
  const close = () => ov.remove();

  const page = h('div', { class: 'rp-page' },
    h('div', { class: 'rp-head' },
      h('div', {}, h('h1', {}, title), subtitle ? h('div', { class: 'sub' }, subtitle) : null),
      h('div', { class: 'meta' }, ref ? h('div', {}, 'الرقم المرجعي: ' + ref) : null, h('div', {}, 'تاريخ الإصدار: ' + stamp))),
    ...sections.filter(s => s.rows.some(r => r[1] !== '' && r[1] != null)).flatMap(s => [
      h('h2', {}, s.heading),
      h('table', {}, ...s.rows.filter(r => r[1] !== '' && r[1] != null).map(([k, v]) =>
        h('tr', {}, h('td', { class: 'k' }, k), h('td', { class: 'v' }, String(v))))),
    ]),
    signatures.length ? h('div', { class: 'rp-sign', style: `--n:${signatures.length}` }, ...signatures.map(s => h('div', {}, s))) : null,
    h('div', { class: 'rp-foot' }, 'صدر هذا التقرير من نظام «أدوات الهندسة الطبية».'));

  const ov = h('div', { id: 'report-overlay' },
    h('div', { class: 'rp-bar' },
      h('button', { onclick: () => window.print() }, '🖨️ طباعة / حفظ PDF'),
      h('button', { onclick: close }, '✕ إغلاق'),
      h('span', {}, 'لحفظ ملف PDF: اختر «حفظ كـ PDF» (Save as PDF) كوجهة في نافذة الطباعة.')),
    page);
  document.body.append(ov);
  ov.scrollTop = 0;
}
