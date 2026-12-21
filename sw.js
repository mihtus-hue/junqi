// Офлайн-кэш для GitHub Pages и любого другого http(s)-хостинга.
// Автономный junqi.html работает и без него: из файла service worker не регистрируется.
//
// Стратегии:
//  - навигация (сам HTML) — network-first: свежая версия важнее офлайна, кэш — запасной путь;
//  - пустой/битый HTML не кэшируется: если сеть отдала пустоту, берём последнюю рабочую копию;
//  - остальные файлы — cache-first с обновлением кэша из сети;
//  - новая версия не активируется сама, кроме случая, когда в кэше уже лежит пустой HTML
//    (такой пользователь иначе не увидит ни игру, ни баннер обновления).

const VERSION = '4.5.0'; // подставляется build.mjs из package.json
const CACHE = 'junqi-v' + VERSION;
const SHELL = './junqi.html';
const MIN_HTML = 200;
const ASSETS = [
  './',
  './index.html',
  SHELL,
  './hub.css',
  './hub.js',
  './styles.css',
  './i18n.js',
  './manifest.webmanifest',
  './hub-board-bamboo.png',
  './hub-board-brass.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './preview.png',
];
const isHtmlUrl = url => url === './' || /\.html(\?.*)?$/.test(url);

// «Настоящий» HTML: непустой, содержит разметку. Одного 200 OK недостаточно:
// GitHub Pages умел отдавать 200 с пустым телом для сжатого варианта.
async function htmlOk(res) {
  if (!res || !res.ok) return false;
  try {
    const text = await res.clone().text();
    return text.trim().length >= MIN_HTML && /<html[\s>]/i.test(text);
  } catch {
    return false;
  }
}

async function putHtml(key, res) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(key, res.clone());
  } catch { /* квота или приватный режим */ }
}

async function putShell(res) {
  return putHtml(SHELL, res);
}

// Главная тоже полноценная HTML-страница, но она не должна затирать игру.
function pageKey(pathname) {
  if (/\/index\.html$/.test(pathname)) return './index.html';
  if (/\/$/.test(pathname)) return './';
  return null;
}

// Ищем пустой HTML в любом кэше — след прошлой версии service worker.
async function hasEmptyShell() {
  try {
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const path of [SHELL, './', './index.html']) {
        const hit = await cache.match(path, { ignoreSearch: true });
        if (hit && !(await htmlOk(hit))) return true;
      }
    }
  } catch { /* кэш недоступен */ }
  return false;
}

async function precache() {
  const cache = await caches.open(CACHE);
  for (const url of ASSETS) {
    try {
      const res = await fetch(url, { cache: 'reload' });
      if (!res || !res.ok) continue;
      // HTML проверяем по содержимому, пустой ответ не кладём в кэш
      if (isHtmlUrl(url) && !(await htmlOk(res))) continue;
      await cache.put(url, res.clone());
    } catch { /* отдельный ресурс не критичен */ }
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const poisoned = await hasEmptyShell();
    await precache();
    // если у пользователя уже закэширован пустой HTML, ждать кнопку «Обновить» бесполезно
    if (poisoned) await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    // на всякий случай убираем пустую оболочку и из текущего кэша
    const cache = await caches.open(CACHE);
    const hit = await cache.match(SHELL, { ignoreSearch: true });
    if (hit && !(await htmlOk(hit))) await cache.delete(SHELL);
    await self.clients.claim();
  })());
});

async function navigationResponse(req) {
  let network = null;
  try {
    // reload обходит HTTP-кэш браузера, где тоже мог осесть пустой 200
    network = await fetch(req.url, { cache: 'reload', redirect: 'follow' });
  } catch { /* сети нет */ }

  if (network && await htmlOk(network)) {
    const pathname = new URL(req.url).pathname;
    if (/\/junqi\.html$/.test(pathname)) putShell(network);
    else {
      const key = pageKey(pathname);
      if (key) putHtml(key, network);
    }
    return network;
  }

  // Сначала отдаём сохранённую копию именно этой страницы: главная — не игра.
  const own = await caches.match(req, { ignoreSearch: true });
  if (own && await htmlOk(own)) return own;

  const cached = await caches.match(SHELL, { ignoreSearch: true });
  if (cached && await htmlOk(cached)) return cached;

  // последняя попытка: обычный запрос (вдруг в HTTP-кэше лежит рабочая копия)
  try {
    const retry = await fetch(req);
    if (retry && await htmlOk(retry)) {
      putShell(retry);
      return retry;
    }
  } catch { /* нет сети */ }

  const lang = String((self.navigator && self.navigator.language) || 'en').toLowerCase();
  const text = lang.startsWith('ru') ? 'Страница временно недоступна. Обновите её позже.'
    : lang.startsWith('zh') ? '页面暂时不可用，请稍后刷新。'
      : 'The page is temporarily unavailable. Please reload later.';
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Junqi</title>'
    + '<p style="font:16px system-ui;padding:24px">' + text + '</p>',
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(navigationResponse(req));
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
