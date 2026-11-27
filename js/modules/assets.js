// وحدة مساعد الصيانة: سجل الأجهزة، الصيانة الوقائية/التصحيحية، المعايرة، فحص السلامة الكهربائية.
import { db, exportAll, importAll } from '../db.js';
import { h, toast, today, addMonths, daysUntil, downloadCSV, downloadJSON } from '../util.js';

const LOG_TYPES = {
  pm: 'صيانة وقائية',
  cm: 'صيانة تصحيحية',
  cal: 'معايرة',
  est: 'فحص السلامة الكهربائية',
};

// حدود افتراضية قابلة للتعديل. راجع المعيار المعتمد لديكم (مثل IEC 62353) وسياسة المنشأة
// وصنف الجهاز (Class I/II وأجزاء التطبيق B/BF/CF) قبل اعتمادها رسميًا.
export const SAFETY_LIMITS = {
  earthOhm: 0.3,      // مقاومة الأرضي الوقائي (Ω) — الحد الأقصى
  leakageUA: 500,     // تيار التسرب (µA) — الحد الأقصى
};

function dueInfo(a) {
  if (!a.nextCal) return { cls: '', text: 'بلا جدولة معايرة' };
  const d = daysUntil(a.nextCal);
  if (d < 0) return { cls: 'bad', text: `متأخرة ${-d} يوم` };
  if (d <= 30) return { cls: 'warn', text: `بعد ${d} يوم` };
  return { cls: 'ok', text: `المعايرة: ${a.nextCal}` };
}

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
  const search = h('input', { type: 'search', placeholder: 'بحث بالاسم أو الرقم التسلسلي أو الرمز أو الموقع' });
  const list = h('div');

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const rows = assets.filter(a => [a.name, a.model, a.serial, a.tag, a.location].join(' ').toLowerCase().includes(q));
    list.replaceChildren(...rows.map(card));
    if (!rows.length) list.append(h('p', { class: 'muted' }, assets.length ? 'لا نتائج.' : 'لا توجد أجهزة بعد. أضف جهازًا للبدء.'));
  };
  const card = a => {
    const due = dueInfo(a);
    return h('div', { class: 'card click', onclick: () => renderDetail(root, a.id) },
      h('div', { class: 'row between' },
        h('b', {}, a.name),
        h('span', { class: 'badge ' + due.cls }, due.text)),
      h('div', { class: 'muted' }, [a.model, a.location, a.tag && '#' + a.tag].filter(Boolean).join(' · ')));
  };
  search.oninput = draw;

  const overdue = assets.filter(a => a.nextCal && daysUntil(a.nextCal) < 0).length;
  root.append(
    h('div', { class: 'row between' }, h('h2', {}, `الأجهزة (${assets.length})`),
      overdue ? h('span', { class: 'badge bad' }, `${overdue} معايرة متأخرة`) : null),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => renderForm(root) }, '➕ إضافة جهاز'),
      h('button', { class: 'btn alt', onclick: () => scan(root) }, '📷 مسح QR/باركود')),
    search, h('div', { style: 'height:10px' }), list,
    h('h3', {}, 'البيانات'),
    h('div', { class: 'row' },
      h('button', { class: 'btn alt', onclick: () => exportCSV() }, 'تصدير CSV'),
      h('button', { class: 'btn alt', onclick: async () => downloadJSON(`biomed-backup-${today()}.json`, await exportAll()) }, 'نسخة احتياطية JSON'),
      h('button', { class: 'btn alt', onclick: () => importBackup(root) }, 'استعادة نسخة')),
  );
  draw();
}

async function exportCSV() {
  const assets = await db.all('assets'), logs = await db.all('logs');
  const byId = Object.fromEntries(assets.map(a => [a.id, a]));
  const rows = [['الجهاز', 'الرمز', 'الرقم التسلسلي', 'الموقع', 'التاريخ', 'النوع', 'الفني', 'ملاحظات', 'مقاومة الأرضي Ω', 'تيار التسرب µA', 'النتيجة']];
  for (const l of logs) {
    const a = byId[l.assetId] || {};
    rows.push([a.name, a.tag, a.serial, a.location, l.date, LOG_TYPES[l.type], l.tech, l.notes, l.earth, l.leakage, l.result]);
  }
  downloadCSV(`maintenance-log-${today()}.csv`, rows);
}

function importBackup(root) {
  const inp = h('input', { type: 'file', accept: 'application/json' });
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      if (!confirm('سيتم استبدال كل البيانات الحالية. متابعة؟')) return;
      await importAll(data);
      toast('تمت الاستعادة');
      renderList(root);
    } catch { toast('ملف غير صالح'); }
  };
  inp.click();
}

/* ---------- مسح QR ---------- */
let scanStream = null, scanTimer = null;
function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  scanStream?.getTracks().forEach(t => t.stop()); scanStream = null;
}

async function scan(root) {
  if (!('BarcodeDetector' in window)) {
    const code = prompt('المتصفح لا يدعم المسح الآلي. أدخل رمز الجهاز يدويًا:');
    if (code) openByTag(root, code.trim());
    return;
  }
  try {
    const detector = new BarcodeDetector({ formats: ['qr_code', 'code_128', 'ean_13', 'code_39'] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    const video = h('video', { autoplay: true, playsinline: true, muted: true });
    video.srcObject = scanStream;
    root.replaceChildren(h('h2', {}, 'مسح رمز الجهاز'), video,
      h('button', { class: 'btn alt', onclick: () => { stopScan(); renderList(root); } }, 'إلغاء'));
    await video.play();
    scanTimer = setInterval(async () => {
      try {
        const found = await detector.detect(video);
        if (found.length) { const v = found[0].rawValue; stopScan(); openByTag(root, v); }
      } catch { /* تجاهل إطارات فاشلة */ }
    }, 400);
  } catch (e) {
    stopScan();
    toast('تعذّر تشغيل الكاميرا: ' + (e.message || e.name));
  }
}

async function openByTag(root, tag) {
  const a = (await db.all('assets')).find(x => x.tag === tag);
  if (a) return renderDetail(root, a.id);
  if (confirm(`لا يوجد جهاز بالرمز "${tag}". إضافته الآن؟`)) renderForm(root, { tag });
  else renderList(root);
}

/* ---------- نموذج الجهاز ---------- */
function renderForm(root, a = {}) {
  const f = {};
  const field = (key, label, attrs = {}) => {
    f[key] = h('input', { value: a[key] ?? '', ...attrs });
    return h('div', {}, h('label', {}, label), f[key]);
  };
  root.replaceChildren(
    h('h2', {}, a.id ? 'تعديل جهاز' : 'جهاز جديد'),
    field('name', 'اسم الجهاز *', { placeholder: 'مثال: جهاز مراقبة مريض' }),
    h('div', { class: 'grid2' }, field('model', 'الموديل / الشركة'), field('serial', 'الرقم التسلسلي')),
    h('div', { class: 'grid2' }, field('tag', 'رمز QR / الباركود'), field('location', 'الموقع / القسم')),
    h('div', { class: 'grid2' },
      field('lastCal', 'تاريخ آخر معايرة', { type: 'date' }),
      field('calMonths', 'دورة المعايرة (أشهر)', { type: 'number', min: 1, inputmode: 'numeric' })),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          if (!f.name.value.trim()) return toast('الاسم مطلوب');
          const rec = { ...a };
          for (const k of Object.keys(f)) rec[k] = f[k].value.trim();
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
  const logs = (await db.byIndex('logs', 'assetId', id)).sort((x, y) => y.date.localeCompare(x.date) || y.id - x.id);
  const due = dueInfo(a);

  root.replaceChildren(
    h('button', { class: 'btn alt', onclick: () => renderList(root) }, '→ رجوع'),
    h('h2', {}, a.name),
    h('div', { class: 'card' },
      h('div', { class: 'muted' }, [a.model, a.serial && 'SN: ' + a.serial, a.location, a.tag && 'الرمز: ' + a.tag].filter(Boolean).join(' · ')),
      h('div', { style: 'margin-top:6px' }, h('span', { class: 'badge ' + due.cls }, due.text))),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => renderLogForm(root, a) }, '➕ تسجيل عملية'),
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
    ...logs.map(l => h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('b', {}, LOG_TYPES[l.type]), h('span', { class: 'muted' }, l.date)),
      l.type === 'est' ? h('div', {}, `الأرضي: ${l.earth} Ω · التسرب: ${l.leakage} µA · `,
        h('span', { class: l.result === 'ناجح' ? 'pass' : 'fail' }, l.result)) : null,
      l.tech ? h('div', { class: 'muted' }, 'الفني: ' + l.tech) : null,
      l.notes ? h('div', {}, l.notes) : null)),
    ...(logs.length ? [] : [h('p', { class: 'muted' }, 'لا توجد سجلات بعد.')]),
  );
}

function renderLogForm(root, a) {
  const type = h('select', {}, ...Object.entries(LOG_TYPES).map(([k, v]) => h('option', { value: k }, v)));
  const date = h('input', { type: 'date', value: today() });
  const tech = h('input', { placeholder: 'اسم الفني', value: localStorage.getItem('tech') || '' });
  const notes = h('textarea', { placeholder: 'ملاحظات، قطع غيار، أعطال...' });
  const earth = h('input', { type: 'number', step: '0.001', inputmode: 'decimal' });
  const leak = h('input', { type: 'number', step: '1', inputmode: 'decimal' });
  const estBox = h('div', { class: 'card', style: 'display:none' },
    h('div', { class: 'muted' }, `الحدود الافتراضية: أرضي ≤ ${SAFETY_LIMITS.earthOhm} Ω ، تسرب ≤ ${SAFETY_LIMITS.leakageUA} µA (عدّلها في SAFETY_LIMITS)`),
    h('div', { class: 'grid2' }, h('div', {}, h('label', {}, 'مقاومة الأرضي (Ω)'), earth), h('div', {}, h('label', {}, 'تيار التسرب (µA)'), leak)));
  const calBox = h('div', { class: 'card', style: 'display:none' },
    h('div', { class: 'muted' }, 'سيُحدَّث تاريخ المعايرة القادمة تلقائيًا حسب دورة الجهاز.'));
  type.onchange = () => {
    estBox.style.display = type.value === 'est' ? '' : 'none';
    calBox.style.display = type.value === 'cal' ? '' : 'none';
  };

  root.replaceChildren(
    h('h2', {}, 'تسجيل عملية: ' + a.name),
    h('label', {}, 'النوع'), type, h('label', {}, 'التاريخ'), date, h('label', {}, 'الفني'), tech,
    estBox, calBox, h('label', {}, 'ملاحظات'), notes,
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        class: 'btn', onclick: async () => {
          const rec = { assetId: a.id, type: type.value, date: date.value, tech: tech.value.trim(), notes: notes.value.trim() };
          if (rec.type === 'est') {
            if (earth.value === '' || leak.value === '') return toast('أدخل قيم الفحص');
            rec.earth = Number(earth.value); rec.leakage = Number(leak.value);
            rec.result = rec.earth <= SAFETY_LIMITS.earthOhm && rec.leakage <= SAFETY_LIMITS.leakageUA ? 'ناجح' : 'غير ناجح';
          }
          if (rec.type === 'cal' && a.calMonths) {
            a.lastCal = rec.date; a.nextCal = addMonths(rec.date, a.calMonths);
            await db.put('assets', a);
          }
          localStorage.setItem('tech', rec.tech);
          await db.put('logs', rec);
          toast(rec.result ? 'النتيجة: ' + rec.result : 'تم الحفظ');
          renderDetail(root, a.id);
        },
      }, 'حفظ'),
      h('button', { class: 'btn alt', onclick: () => renderDetail(root, a.id) }, 'إلغاء')),
  );
}
