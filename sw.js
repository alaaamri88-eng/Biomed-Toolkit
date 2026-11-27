// Service worker: يخزّن ملفات التطبيق للعمل بدون إنترنت.
// عند تعديل أي ملف غيّر رقم VERSION ليُحدَّث التخزين لدى المستخدمين.
const VERSION = 'v1';
const FILES = [
  './', 'index.html', 'manifest.json', 'icon.svg', 'css/style.css',
  'js/app.js', 'js/db.js', 'js/util.js',
  'js/modules/assets.js', 'js/modules/ppg.js', 'js/modules/tremor.js'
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
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
