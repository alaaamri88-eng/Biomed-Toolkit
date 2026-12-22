// Service worker: يخزّن ملفات التطبيق للعمل بدون إنترنت.
// الاستراتيجية: الشبكة أولًا (فتصلك التحديثات فور رفعها على GitHub) ثم الكاش عند انقطاع الإنترنت.
const VERSION = 'v7';
const FILES = [
  './', 'index.html', 'manifest.json', 'icon.svg', 'css/style.css',
  'js/app.js', 'js/db.js', 'js/util.js', 'js/importer.js', 'js/xlsx.js', 'js/events.js', 'js/report.js', 'js/mail.js', 'js/catalog.js',
  'js/modules/assets.js', 'js/modules/indicators.js', 'js/modules/requests.js', 'js/modules/monthly.js', 'js/modules/ppg.js', 'js/modules/tremor.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put(e.request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
