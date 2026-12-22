// إرسال البلاغات بالإيميل (بدون خادم): يفتح تطبيق البريد في الجهاز برسالة جاهزة، والمستخدم يضغط «إرسال».
// الإعدادات: بريد فريق الصيانة (مشترك) + بريد مدير كل مركز — تُحفظ في هذا الجهاز فقط.
// ملاحظة: التذكير التلقائي دون فتح البرنامج يحتاج خادمًا (مرحلة المزامنة المركزية)؛ هنا يظهر تنبيه داخل البرنامج بعد 5 أيام.
import { db } from './db.js';
import { h, toast, today, daysUntil } from './util.js';

export const REMIND_DAYS = 5;
const KEY = 'mailCfg';

export function mailCfg() {
  try { const c = JSON.parse(localStorage.getItem(KEY) || '{}'); return { maint: c.maint || '', managers: c.managers || {}, mode: c.mode || 'mailto', requestsTo: c.requestsTo || '' }; }
  catch { return { maint: '', managers: {}, mode: 'mailto', requestsTo: '' }; }
}
const saveCfg = c => localStorage.setItem(KEY, JSON.stringify(c));
export function renameMailCenter(oldName, newName) {
  const c = mailCfg();
  if (c.managers[oldName] && !c.managers[newName]) c.managers[newName] = c.managers[oldName];
  delete c.managers[oldName];
  saveCfg(c);
}

const split = s => String(s || '').split(/[,;،\s]+/).map(x => x.trim()).filter(Boolean);
const okMail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const pad = n => String(n).padStart(4, '0');
const daysSince = d => -daysUntil(d);

export const lastMail = l => (l.mails && l.mails.length ? l.mails[l.mails.length - 1] : null);
// يحتاج تذكيرًا: بلاغ مفتوح أُرسل سابقًا وانقضت 5 أيام أو أكثر على آخر إرسال
export const needsReminder = l => l.type === 'wo' && l.status !== 'مغلق' && !!lastMail(l) && daysSince(lastMail(l).date) >= REMIND_DAYS;

// أنواع الروابط: mailto (تطبيق البريد الافتراضي) | gmail (Gmail على الويب) | outlook (Outlook على الويب)
export const MAIL_MODES = { mailto: 'تطبيق البريد الافتراضي في الجهاز', gmail: 'Gmail على الويب (يفتح نافذة رسالة جاهزة)', outlook: 'Outlook على الويب' };
const enc = encodeURIComponent;
function linkFor(mode, to, cc, subject, body) {
  if (mode === 'gmail') return `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to)}${cc ? '&cc=' + enc(cc) : ''}&su=${enc(subject)}&body=${enc(body)}`;
  if (mode === 'outlook') return `https://outlook.office.com/mail/deeplink/compose?to=${enc(to)}${cc ? '&cc=' + enc(cc) : ''}&subject=${enc(subject)}&body=${enc(body)}`;
  return `mailto:${to}?${cc ? 'cc=' + cc + '&' : ''}subject=${enc(subject)}&body=${enc(body)}`;
}

export function woMailUrl(l, a, reminder) {
  const cfg = mailCfg();
  const days = Math.max(0, daysSince(l.date));
  const ref = 'WO-' + pad(l.id);
  const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
  const build = descMax => {
    const lines = [
      reminder ? `تذكير: ما زال البلاغ التالي مفتوحًا منذ ${days} يوم دون إغلاق.` : 'بلاغ عطل جديد:',
      `رقم البلاغ: ${ref}`,
      `المركز: ${a.center || ''}${a.department ? ' / ' + a.department : ''}`,
      `الجهاز: ${a.name || ''}${a.model && a.model !== 'NA' ? ' - ' + a.model : ''}`,
      a.tag ? `الباركود: ${a.tag}` : null,
      a.serial && a.serial !== 'NA' ? `الرقم التسلسلي: ${a.serial}` : null,
      `تاريخ البلاغ: ${l.date} (الأولوية: ${l.priority || 'عادية'})`,
      `وصف العطل: ${clip(l.notes || '', descMax)}`,
      l.reporter ? `مقدّم البلاغ: ${l.reporter}` : null,
      l.estCost != null ? `التكلفة التقديرية: ${l.estCost} ريال` : null,
      '', 'أُرسل من نظام «أدوات الهندسة الطبية».',
    ];
    const cc = split(cfg.managers[a.center] || '').join(',');
    const subject = `${reminder ? 'تذكير: ' : ''}بلاغ عطل ${ref} - ${a.name || ''} - ${a.center || ''}`;
    return linkFor(cfg.mode, split(cfg.maint).join(','), cc, subject, lines.filter(x => x !== null).join('\r\n'));
  };
  let url = build(300);
  if (url.length > 1900) url = build(80);    // بعض برامج البريد تقطع الروابط الطويلة
  return url;
}

// فتح رسالة عامة (تُستخدم لطلبات التجهيز). إن طال الرابط جدًا تُستخدم النسخة المختصرة من النص.
export function openMail({ to, cc = '', subject, body, shortBody }) {
  const cfg = mailCfg();
  const max = cfg.mode === 'mailto' ? 1900 : 7000;
  const T = split(to).join(','), C = split(cc).join(',');
  let url = linkFor(cfg.mode, T, C, subject, body), short = false;
  if (url.length > max && shortBody) { url = linkFor(cfg.mode, T, C, subject, shortBody); short = true; }
  if (cfg.mode === 'mailto') location.href = url;
  else if (!window.open(url, '_blank')) location.href = url;
  return short;
}

// يفتح الرسالة ويسجّل الإرسال على البلاغ. يعيد true إن فُتحت.
export async function sendWO(l, a, reminder = false) {
  const cfg = mailCfg();
  if (!split(cfg.maint).length) { toast('أضف بريد فريق الصيانة أولًا من «✉️ إعدادات الإيميل» في القائمة الرئيسية', 6000); return false; }
  if (!cfg.managers[a.center]) toast(`لم يُسجَّل بريد مدير «${a.center}» — سيُرسَل لفريق الصيانة فقط`, 4000);
  const fresh = await db.get('logs', l.id);
  if (!fresh) return false;
  fresh.mails = [...(fresh.mails || []), { date: today(), reminder: !!reminder }];
  await db.put('logs', fresh);
  const url = woMailUrl(fresh, a, reminder);
  if (cfg.mode === 'mailto') location.href = url;
  else if (!window.open(url, '_blank')) location.href = url;     // إن مُنعت النافذة المنبثقة
  return true;
}

export async function renderMailSettings(root, back) {
  const assets = await db.all('assets');
  const centers = [...new Set(assets.map(a => a.center).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
  const cfg = mailCfg();
  const mode = h('select', {}, ...Object.entries(MAIL_MODES).map(([k, v]) => h('option', { value: k }, v)));
  mode.value = cfg.mode;
  const reqTo = h('input', { type: 'email', placeholder: 'requests@example.com', value: cfg.requestsTo, dir: 'ltr' });
  const maint = h('input', { type: 'email', multiple: true, placeholder: 'maintenance@example.com', value: cfg.maint, dir: 'ltr' });
  const rows = centers.map(c => [c, h('input', { type: 'email', multiple: true, placeholder: 'بريد مدير المركز', value: cfg.managers[c] || '', dir: 'ltr' })]);
  root.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:8px' }, h('button', { class: 'btn alt', onclick: back }, '🏠 الرئيسية')),
    h('h2', {}, '✉️ إعدادات الإيميل'),
    h('div', { class: 'notice' }, 'تُحفظ هذه العناوين في هذا الجهاز فقط. عند الضغط على «إرسال بالإيميل» يفتح تطبيق البريد برسالة جاهزة وتضغط أنت «إرسال». يمكن كتابة أكثر من بريد مفصولة بفاصلة.'),
    h('label', {}, 'طريقة فتح الرسالة'), mode,
    h('div', { class: 'muted' }, 'إن كان الضغط على «إرسال بالإيميل» لا يفتح نافذة رسالة جاهزة، اختر Gmail على الويب.'),
    h('label', {}, 'بريد فريق الصيانة (مشترك لكل المراكز)'), maint,
    h('label', {}, 'بريد الجهة المختصة بطلبات التجهيز (واحد)'), reqTo,
    h('h3', {}, 'بريد مدير كل مركز (نسخة CC)'),
    ...rows.map(([c, i]) => h('div', {}, h('label', {}, c), i)),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: () => {
          const all = [maint, reqTo, ...rows.map(r => r[1])];
          const bad = all.flatMap(i => split(i.value)).find(x => !okMail(x));
          if (bad) return toast('بريد غير صحيح: ' + bad, 4000);
          saveCfg({ mode: mode.value, requestsTo: split(reqTo.value).join(', '), maint: split(maint.value).join(', '), managers: Object.fromEntries(rows.map(([c, i]) => [c, split(i.value).join(', ')]).filter(([, v]) => v)) });
          toast('تم حفظ الإعدادات');
          back();
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: back }, 'إلغاء')));
}
