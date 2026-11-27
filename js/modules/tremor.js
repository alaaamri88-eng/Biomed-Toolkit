// وحدة تحليل الرعشة: تسجيل مقياس التسارع أثناء تثبيت الجهاز باليد، وحساب الطيف الترددي.
// للأغراض التعليمية والهندسية فقط — ليست أداة تشخيص.
import { db } from '../db.js';
import { h, toast } from '../util.js';

const DURATION_MS = 10000;
const F_MIN = 1, F_MAX = 12, F_STEP = 0.1;

let listener = null, timer = 0;
function stop() {
  if (listener) window.removeEventListener('devicemotion', listener);
  listener = null; clearTimeout(timer);
}

export const tremorModule = {
  id: 'tremor',
  title: 'الرعشة',
  icon: '📈',
  destroy: stop,
  render(root) {
    const status = h('div', { class: 'muted' }, 'أمسك الجهاز بيد ممدودة وثابتة قدر الإمكان ثم اضغط ابدأ.');
    const freq = h('div', { class: 'big' }, '--');
    const stats = h('div', { class: 'stats' });
    const chart = h('canvas', { width: 600, height: 150 });
    const btn = h('button', { class: 'btn', onclick: () => start() }, 'ابدأ (10 ثوانٍ)');
    const hist = h('div');

    root.append(
      h('h2', {}, 'تحليل الرعشة بمقياس التسارع'),
      h('div', { class: 'card' },
        h('div', { class: 'row between' }, h('div', {}, freq, h('div', { class: 'muted' }, 'التردد السائد (Hz)')), btn),
        h('div', { style: 'height:10px' }), chart, status, stats),
      h('div', { class: 'notice' }, 'أداة تعليمية/هندسية وليست أداة تشخيص. دقة الحساس وتردد العيّنات يختلفان من جهاز لآخر؛ المتصفحات قد تحدّ من معدل القراءة.'),
      h('h3', {}, 'آخر القياسات'), hist);

    async function loadHist() {
      const rows = (await db.all('measurements')).filter(m => m.kind === 'tremor').slice(-5).reverse();
      hist.replaceChildren(...(rows.length ? rows.map(m => h('div', { class: 'card' },
        `${m.peakHz} Hz · RMS ${m.rms} m/s² · ${m.fs} Hz عيّنات`,
        h('div', { class: 'muted' }, new Date(m.at).toLocaleString('ar')))) : [h('p', { class: 'muted' }, 'لا توجد قياسات.')]));
    }
    loadHist();

    async function start() {
      if (!('DeviceMotionEvent' in window)) return toast('الحساس غير مدعوم في هذا المتصفح');
      if (typeof DeviceMotionEvent.requestPermission === 'function') {   // iOS
        try { if (await DeviceMotionEvent.requestPermission() !== 'granted') return toast('تم رفض إذن الحساس'); }
        catch { return toast('تعذّر طلب إذن الحساس'); }
      }
      stop(); btn.disabled = true; freq.textContent = '--'; stats.replaceChildren();
      const data = [];                                       // {t,x,y,z}
      listener = e => {
        const a = e.acceleration && e.acceleration.x != null ? e.acceleration : e.accelerationIncludingGravity;
        if (a && a.x != null) data.push({ t: performance.now() / 1000, x: a.x, y: a.y, z: a.z });
      };
      window.addEventListener('devicemotion', listener);
      status.textContent = 'جارٍ التسجيل... ثبّت الجهاز.';
      timer = setTimeout(() => {
        stop(); btn.disabled = false;
        const res = analyze(data);
        if (!res) return (status.textContent = 'لم تصل بيانات كافية من الحساس. جرّب متصفحًا آخر أو أعد المحاولة.');
        freq.textContent = res.peakHz;
        status.textContent = 'اكتمل التحليل.';
        stats.replaceChildren(
          h('div', {}, h('b', {}, res.rms), 'RMS (m/s²)'),
          h('div', {}, h('b', {}, res.fs), 'معدل العيّنات (Hz)'),
          h('div', {}, h('b', {}, res.n), 'عدد العيّنات'));
        drawSpectrum(chart, res.spectrum);
        db.put('measurements', { kind: 'tremor', at: Date.now(), peakHz: res.peakHz, rms: res.rms, fs: res.fs }).then(loadHist);
      }, DURATION_MS);
    }
  },
};

function analyze(data) {
  if (data.length < 100) return null;
  const n = data.length, span = data[n - 1].t - data[0].t;
  const fs = n / span;
  const axes = ['x', 'y', 'z'].map(k => {
    const m = data.reduce((s, d) => s + d[k], 0) / n;      // إزالة الثابت (الجاذبية)
    return data.map(d => d[k] - m);
  });
  const t = data.map(d => d.t - data[0].t);

  // RMS للمقدار الكلي
  let ss = 0;
  for (let i = 0; i < n; i++) ss += axes[0][i] ** 2 + axes[1][i] ** 2 + axes[2][i] ** 2;
  const rms = Math.sqrt(ss / n);

  // طيف القدرة بتحويل فورييه مباشر (يتحمل العيّنات غير المنتظمة زمنيًا)
  const spectrum = [];
  for (let f = F_MIN; f <= F_MAX + 1e-9; f += F_STEP) {
    let p = 0;
    for (const ax of axes) {
      let c = 0, s = 0;
      for (let i = 0; i < n; i++) { const w = 2 * Math.PI * f * t[i]; c += ax[i] * Math.cos(w); s += ax[i] * Math.sin(w); }
      p += (c * c + s * s) / (n * n);
    }
    spectrum.push({ f: +f.toFixed(1), p });
  }
  const peak = spectrum.reduce((a, b) => (b.p > a.p ? b : a));
  return { peakHz: peak.f, rms: +rms.toFixed(3), fs: Math.round(fs), n, spectrum };
}

function drawSpectrum(canvas, sp) {
  const c = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  c.clearRect(0, 0, W, H);
  const max = Math.max(...sp.map(s => s.p)) || 1, bw = W / sp.length;
  c.fillStyle = '#0e7a8c';
  sp.forEach((s, i) => { const bh = (s.p / max) * (H - 20); c.fillRect(i * bw, H - 16 - bh, bw - 1, bh); });
  c.fillStyle = '#888'; c.font = '12px sans-serif';
  for (let f = 2; f <= F_MAX; f += 2) c.fillText(f + ' Hz', ((f - F_MIN) / (F_MAX - F_MIN)) * W - 14, H - 2);
}
