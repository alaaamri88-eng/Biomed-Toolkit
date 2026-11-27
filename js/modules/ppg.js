// وحدة النبض: تقدير معدل النبض وتغيّر النبض (HRV) بتقنية PPG عبر الكاميرا والفلاش.
// للأغراض التعليمية والهندسية فقط — ليست جهازًا طبيًا معتمدًا.
import { db } from '../db.js';
import { h, toast, mean, median } from '../util.js';

const DURATION_MS = 20000;   // مدة القياس
const SIZE = 40;             // أبعاد الإطار المصغّر للتحليل

let stream = null, raf = 0, running = false;

function stop() {
  running = false;
  cancelAnimationFrame(raf);
  stream?.getVideoTracks().forEach(t => { try { t.applyConstraints({ advanced: [{ torch: false }] }); } catch {} t.stop(); });
  stream = null;
}

export const ppgModule = {
  id: 'ppg',
  title: 'النبض',
  icon: '❤️',
  destroy: stop,
  render(root) {
    const video = h('video', { playsinline: true, muted: true, style: 'display:none' });
    const wave = h('canvas', { width: 600, height: 150 });
    const status = h('div', { class: 'muted' }, 'اضغط ابدأ، ثم غطِّ عدسة الكاميرا الخلفية والفلاش بإصبعك برفق.');
    const bpm = h('div', { class: 'big' }, '--');
    const stats = h('div', { class: 'stats' });
    const startBtn = h('button', { class: 'btn', onclick: () => start() }, 'ابدأ القياس');
    const hist = h('div');

    root.append(
      h('h2', {}, 'قياس النبض بالكاميرا'),
      h('div', { class: 'card' },
        h('div', { class: 'row between' }, h('div', {}, bpm, h('div', { class: 'muted' }, 'نبضة/دقيقة')), startBtn),
        h('div', { style: 'height:10px' }), wave, status, stats),
      h('div', { class: 'notice' }, 'أداة تعليمية/هندسية وليست جهازًا طبيًا معتمدًا؛ لا تعتمد قراءاتها في التشخيص أو القرارات العلاجية. الحركة والإضاءة وضغط الإصبع تؤثر على الدقة.'),
      h('h3', {}, 'آخر القياسات'), hist, video);

    async function loadHist() {
      const rows = (await db.all('measurements')).filter(m => m.kind === 'ppg').slice(-5).reverse();
      hist.replaceChildren(...(rows.length ? rows.map(m => h('div', { class: 'card' },
        `${m.bpm} نبضة/د · RMSSD ${m.rmssd} ms · الجودة ${m.quality}%`,
        h('div', { class: 'muted' }, new Date(m.at).toLocaleString('ar')))) : [h('p', { class: 'muted' }, 'لا توجد قياسات.')]));
    }
    loadHist();

    async function start() {
      stop();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 160 }, height: { ideal: 120 }, frameRate: { ideal: 30 } },
          audio: false,
        });
      } catch (e) { return toast('تعذّر الوصول للكاميرا: ' + (e.message || e.name)); }

      const track = stream.getVideoTracks()[0];
      try { if (track.getCapabilities?.().torch) await track.applyConstraints({ advanced: [{ torch: true }] }); }
      catch { /* بعض الأجهزة لا تدعم الفلاش من المتصفح — استخدم إضاءة ساطعة */ }

      video.srcObject = stream;
      await video.play();
      const cv = document.createElement('canvas'); cv.width = cv.height = SIZE;
      const cx = cv.getContext('2d', { willReadFrequently: true });

      let samples = [], t0 = null;
      running = true; startBtn.disabled = true; bpm.textContent = '--'; stats.replaceChildren();

      const tick = now => {
        if (!running) return;
        cx.drawImage(video, 0, 0, SIZE, SIZE);
        const d = cx.getImageData(0, 0, SIZE, SIZE).data;
        let r = 0, g = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; }
        r /= SIZE * SIZE; g /= SIZE * SIZE;

        const covered = r > 90 && g < r * 0.55;      // إصبع يغطي العدسة
        if (!covered) { samples = []; t0 = null; status.textContent = 'ضع إصبعك على العدسة والفلاش...'; }
        else {
          if (t0 === null) t0 = now;
          samples.push({ t: now, v: r });
          const el = now - t0;
          status.textContent = `جارٍ القياس... ${Math.ceil((DURATION_MS - el) / 1000)} ث`;
          if (el >= DURATION_MS) { finish(samples); return; }
        }
        drawWave(wave, samples);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }

    async function finish(samples) {
      stop(); startBtn.disabled = false;
      const res = analyze(samples);
      if (!res) { status.textContent = 'الإشارة ضعيفة. أعد المحاولة بثبات وإضاءة أفضل.'; return; }
      bpm.textContent = res.bpm;
      status.textContent = 'اكتمل القياس.';
      stats.replaceChildren(
        h('div', {}, h('b', {}, res.rmssd), 'RMSSD (ms)'),
        h('div', {}, h('b', {}, res.sdnn), 'SDNN (ms)'),
        h('div', {}, h('b', {}, res.quality + '%'), 'جودة الإشارة'));
      await db.put('measurements', { kind: 'ppg', at: Date.now(), ...res });
      loadHist();
    }
  },
};

/* ---------- المعالجة ---------- */
function filtered(samples) {
  const n = samples.length;
  const span = (samples[n - 1].t - samples[0].t) / 1000;
  const fps = n / span;
  const w = Math.max(3, Math.round(fps * 0.75));       // نافذة إزالة الانحراف البطيء
  const v = samples.map(s => s.v), out = new Array(n);
  let sum = 0;
  const pre = [0]; for (const x of v) pre.push(pre.at(-1) + x);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - (w >> 1)), b = Math.min(n, i + (w >> 1) + 1);
    out[i] = -(v[i] - (pre[b] - pre[a]) / (b - a));    // نعكس الإشارة: الامتصاص الأعلى = ذروة النبض
  }
  // تنعيم خفيف
  const sm = out.map((_, i) => mean(out.slice(Math.max(0, i - 2), i + 3)));
  return sm;
}

function analyze(samples) {
  if (samples.length < 100) return null;
  const y = filtered(samples), t = samples.map(s => s.t);
  const thr = 0.25 * Math.sqrt(mean(y.map(x => x * x)));
  const peaks = [];
  for (let i = 2; i < y.length - 2; i++) {
    if (y[i] > thr && y[i] > y[i - 1] && y[i] >= y[i + 1] && y[i] > y[i - 2] && y[i] >= y[i + 2]) {
      if (!peaks.length || t[i] - t[peaks.at(-1)] > 300) peaks.push(i);
      else if (y[i] > y[peaks.at(-1)]) peaks[peaks.length - 1] = i;
    }
  }
  if (peaks.length < 8) return null;
  const ibi = peaks.slice(1).map((p, i) => t[p] - t[peaks[i]]);
  const med = median(ibi);
  const good = ibi.filter(x => Math.abs(x - med) < 0.3 * med);
  if (good.length < 6) return null;
  const diffs = good.slice(1).map((x, i) => x - good[i]);
  const m = mean(good);
  return {
    bpm: Math.round(60000 / m),
    rmssd: Math.round(Math.sqrt(mean(diffs.map(d => d * d)))),
    sdnn: Math.round(Math.sqrt(mean(good.map(x => (x - m) ** 2)))),
    quality: Math.round(100 * good.length / ibi.length),
  };
}

function drawWave(canvas, samples) {
  const c = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  c.clearRect(0, 0, W, H);
  if (samples.length < 20) return;
  const recent = samples.slice(-150);
  const y = filtered(recent);
  const max = Math.max(...y.map(Math.abs)) || 1;
  c.strokeStyle = '#e0245e'; c.lineWidth = 2; c.beginPath();
  y.forEach((v, i) => {
    const px = (i / (y.length - 1)) * W, py = H / 2 - (v / max) * (H * 0.4);
    i ? c.lineTo(px, py) : c.moveTo(px, py);
  });
  c.stroke();
}
