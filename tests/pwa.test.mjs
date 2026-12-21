// PWA: манифест, иконки, service worker и реальная работа офлайн.
// Запуск: node tests/pwa.test.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW_TEST_VARIANT = path.join(ROOT, '.sw-test');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

/* 1. статические файлы */
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
ok(manifest.name && manifest.short_name, 'у манифеста есть имя и короткое имя');
eq(manifest.display, 'standalone', 'манифест запускает приложение отдельным окном');
ok(/junqi\.html/.test(manifest.start_url), 'стартовая страница — junqi.html');
ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'в манифесте три иконки');
ok(manifest.icons.some(i => i.purpose === 'maskable'), 'есть maskable-иконка');
for (const icon of manifest.icons) {
  ok(fs.existsSync(path.join(ROOT, icon.src)), 'иконка на месте: ' + icon.src);
}

const swSource = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
ok(/addEventListener\('install'/.test(swSource), 'service worker кэширует при установке');
ok(/addEventListener\('fetch'/.test(swSource), 'service worker перехватывает запросы');
ok(/junqi\.html/.test(swSource), 'в кэш входит junqi.html');
ok(/req\.mode === 'navigate'/.test(swSource), 'навигация обслуживается network-first');
ok(/SKIP_WAITING/.test(swSource), 'новая версия активируется по команде страницы');
const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const swVersion = (swSource.match(/const VERSION = '([^']+)'/) || [])[1];
eq(swVersion, pkgVersion, 'версия service worker совпадает с package.json');

const html = fs.readFileSync(path.join(ROOT, 'junqi.html'), 'utf8');
ok(/rel="manifest"/.test(html), 'страница ссылается на манифест');
ok(/serviceWorker\.register\('sw\.js', \{ updateViaCache: 'none' \}\)/.test(html), 'страница регистрирует service worker без кэша скрипта');
ok(/location\.protocol === 'http:'/.test(html), 'регистрация только по http(s), из файла не нужна');
ok(/id="updateBar"/.test(html) && /id="btn-update"/.test(html), 'есть уведомление о новой версии');
ok(/controllerchange/.test(html), 'после активации страница перезагружается');
ok(/100dvh/.test(html), 'мобильная вёрстка считает динамическую высоту окна');
ok(/env\(safe-area-inset-bottom\)/.test(html), 'учтены безопасные зоны экрана');
ok(/display-mode:standalone/.test(html), 'учтён полноэкранный режим PWA');

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok(!/http-equiv="refresh"/.test(indexHtml), 'нет meta-refresh, теряющего ?lang=');
ok(/junqi\.html/.test(indexHtml) && /app\.html/.test(indexHtml), 'главная ведёт в одиночную и сетевую игру');
ok(/id="collection"/.test(indexHtml) && /game-slot/.test(indexHtml), 'на главной есть полка для будущих игр');

/* 2. настоящий http-сервер и браузер */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]);
  // тест обновления: отдаём изменённый sw.js, не трогая файл в репозитории
  if (rel === '/sw.js' && fs.existsSync(SW_TEST_VARIANT)) {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(fs.readFileSync(SW_TEST_VARIANT, 'utf8'));
    return;
  }
  // имитация сбоя GitHub Pages: сжатый HTML приходит с 200 и пустым телом
  if (rel === '/junqi.html' && /[?&]poison=1/.test(req.url)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('');
    return;
  }
  const file = path.join(ROOT, rel === '/' ? 'junqi.html' : rel.slice(1));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  server.close();
  process.exit(0);
}

const page = await launch({ width: 900, height: 1000, url: `http://127.0.0.1:${port}/junqi.html?lang=ru` });
try {
  const { evaluate, waitFor, send, sleep } = page;
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница открылась по http');

  const sw = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const hit = await caches.match('./junqi.html');
    return { supported: true, scope: reg.scope, keys, cached: !!hit };
  })()`);
  eq(sw.supported, true, 'service worker поддерживается');
  ok(Array.isArray(sw.keys) && sw.keys.some(k => k.startsWith('junqi-')), 'кэш создан: ' + JSON.stringify(sw.keys));
  eq(sw.cached, true, 'junqi.html лежит в кэше');
  ok(sw.scope.includes(`:${port}/`), 'область действия — каталог игры');

  // перезагрузка под управлением SW, затем — офлайн
  await send('Page.reload');
  await new Promise(r => setTimeout(r, 800));
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'перезагрузка под SW прошла');

  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  await send('Page.reload');
  await new Promise(r => setTimeout(r, 500));
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница работает офлайн из кэша');
  const offlineState = await evaluate(`({
    pieces: document.querySelectorAll('.cell .piece').length,
    title: document.title,
    manifest: !!document.querySelector('link[rel="manifest"]'),
  })`);
  eq(offlineState.pieces, 50, 'офлайн нарисованы обе армии');
  ok(offlineState.title.includes('Цзюньци'), 'заголовок на месте');
  eq(offlineState.manifest, true, 'манифест подключён');

  await send('Network.emulateNetworkConditions', {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });

  // пустой 200 от сети не должен затирать рабочую копию: отдаём её из кэша
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/junqi.html?poison=1` });
  await sleep(900);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000),
    'пустой HTML из сети заменён кэшированной страницей');
  const poisoned = await evaluate(`({
    pieces: document.querySelectorAll('.cell .piece').length,
    bodyLen: document.body.innerText.trim().length,
    title: document.title,
  })`);
  eq(poisoned.pieces, 50, 'страница из кэша нарисовала 50 фигур');
  ok(poisoned.bodyLen > 100, 'страница не пустая: ' + poisoned.bodyLen);
  ok(poisoned.title.length > 3, 'заголовок игры на месте: ' + poisoned.title);
  const shellLen = await evaluate(`(async () => {
    const c = await caches.open((await caches.keys()).find(k => k.startsWith('junqi-')));
    const r = await c.match('./junqi.html', { ignoreSearch: true });
    return r ? (await r.text()).length : 0;
  })()`);
  ok(shellLen > 10000, 'в кэше осталась рабочая копия: ' + shellLen + ' символов');

  // обновление: изменённый sw.js -> баннер -> «Обновить» -> перезагрузка
  fs.writeFileSync(SW_TEST_VARIANT, fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8') + '\n// test update\n');
  await evaluate(`navigator.serviceWorker.getRegistration().then(r => r && r.update())`);
  ok(await waitFor(`!document.getElementById('updateBar').hidden`, 10000), 'показан баннер о новой версии');
  const updateText = await evaluate(`document.getElementById('updateBar').textContent`);
  ok(/обновить/i.test(updateText), 'в баннере есть кнопка обновления: ' + updateText.trim());
  await send('Page.enable');
  await evaluate(`document.getElementById('btn-update').click(), true`);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 15000), 'после обновления страница перезагрузилась');
  fs.rmSync(SW_TEST_VARIANT, { force: true });

  // восстановление пользователя, у которого в кэше уже лежит пустой HTML
  await sleep(1500); // даём предыдущей навигации закончить запись кэша
  const token = await evaluate(`window.__recoveryToken = String(Math.random()), window.__recoveryToken`);
  eq(await evaluate(`(async () => {
    const key = (await caches.keys()).find(k => k.startsWith('junqi-'));
    const cache = await caches.open(key);
    await cache.put('./junqi.html', new Response('', { headers: { 'content-type': 'text/html' } }));
    const hit = await cache.match('./junqi.html');
    return (await hit.text()).length;
  })()`), 0, 'кэш искусственно испорчен пустым HTML');
  fs.writeFileSync(SW_TEST_VARIANT, fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')
    + '\n// recovery test ' + Date.now() + '\n');
  await evaluate(`(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
    return true;
  })()`);
  ok(await waitFor(`window.__recoveryToken !== ${JSON.stringify(token)} && !!document.querySelector('.board .cell .piece')`, 20000),
    'новый SW сам активировался и восстановил страницу из пустого кэша');
  const restoredLen = await evaluate(`(async () => {
    const key = (await caches.keys()).find(k => k.startsWith('junqi-'));
    const cache = await caches.open(key);
    const hit = await cache.match('./junqi.html', { ignoreSearch: true });
    return hit ? (await hit.text()).length : 0;
  })()`);
  ok(restoredLen > 10000, 'рабочая копия вернулась в кэш: ' + restoredLen + ' символов');
  fs.rmSync(SW_TEST_VARIANT, { force: true });

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  fs.rmSync(SW_TEST_VARIANT, { force: true });
  await page.close();
  server.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
