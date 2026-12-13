// Офлайн-кэш для GitHub Pages и любого другого http(s)-хостинга.
// Автономный junqi.html работает и без него: из файла service worker не регистрируется.
//
// Стратегии:
//  - навигация (сам HTML) — network-first: свежая версия важнее офлайна, кэш — запасной путь;
//  - остальные файлы — cache-first с обновлением кэша из сети;
//  - новая версия не активируется сама: страница показывает «Доступно обновление»
//    и присылает SKIP_WAITING, после чего перезагружается.

const VERSION = '3.7.0'; // подставляется build.mjs из package.json
const CACHE = 'junqi-v' + VERSION;
const SHELL = './junqi.html';
const ASSETS = [
  './',
  SHELL,
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './preview.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS).catch(() => cache.addAll(ASSETS.slice(0, 4)))),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // навигация: сначала сеть, кэш — только если сети нет
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(SHELL, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(SHELL, { ignoreSearch: true })),
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(SHELL));
    }),
  );
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
});
