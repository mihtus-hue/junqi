// Главная страница сайта: хаб «Игротека» и маршруты к одиночной и сетевой игре.
// Запуск: node tests/hub.test.mjs

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

/* 1. Разметка и подключаемые ресурсы */
const index = read('index.html');
const hubJs = read('hub.js');
const hubCss = read('hub.css');

ok(/<title[^>]+data-ru=/.test(index), 'заголовок страницы переводится');
ok(/id="langSel"/.test(index), 'есть переключатель языка');
ok(/href="junqi\.html\?mode=ai/.test(index), 'кнопка одиночной игры ведёт в junqi.html?mode=ai');
ok(/href="junqi\.html\?mode=duo/.test(index), 'ссылка «вдвоём» ведёт в junqi.html?mode=duo');
ok(/href="app\.html/.test(index), 'сетевая игра ведёт в app.html');
ok(/id="collection"/.test(index), 'есть раздел коллекции');
ok((index.match(/class="game-slot /g) || []).length >= 3, 'на полке оставлены места для будущих игр');
ok(/hub-board-bamboo\.png/.test(index) && /hub-board-brass\.png/.test(index), 'обложки доски подключены');
ok(/href="hub\.css"/.test(index) && /src="hub\.js"/.test(index), 'внешние стили и скрипт хаба');
ok(/src="i18n\.js"/.test(index), 'хаб использует общий словарь');
for (const match of index.matchAll(/<script\b([^>]*)>/g)) {
  ok(/\bsrc=/.test(match[1]), 'встроенных скриптов нет: их запрещает CSP сервера');
}
ok(/data-game-link/.test(index), 'ссылки на игры помечены для передачи языка');

ok(/URLSearchParams/.test(hubJs) && /app\.html/.test(hubJs) && /room/.test(hubJs),
  'старые ссылки ?room= перенаправляются в сетевой клиент');
ok(/junqi\.theme/.test(hubJs) && /themeBtn/.test(hubJs), 'тема читается и переключается');
ok(/prefers-reduced-motion/.test(hubCss), 'учтено уменьшение движения');
ok(/max-width:\s*560px/.test(hubCss) && /max-width:\s*640px/.test(hubCss), 'есть мобильные брейкпоинты');

const solo = read('junqi.html');
ok(/URLSearchParams\(location\.search\)\.get\('mode'\)/.test(solo), 'одиночная игра понимает ?mode=ai|duo');

const sw = read('sw.js');
ok(/\.\/hub\.css/.test(sw) && /\.\/hub\.js/.test(sw) && /\.\/hub-board-bamboo\.png/.test(sw),
  'service worker кэширует ресурсы главной');
ok(/caches\.match\(req, \{ ignoreSearch: true \}\)/.test(sw), 'офлайн-навигация сначала ищет сохранённую страницу');
ok(/function pageKey/.test(sw) && /putShell\(network\)/.test(sw) && /putHtml\(key, network\)/.test(sw),
  'кэш хаба и одиночной игры разделены');

/* 2. Сервер отдаёт хаб, игру и сеть по правильным адресам */
const app = createApp({ moveMs: 5000, graceMs: 2000 });
const addr = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;

try {
  {
    const res = await fetch(base + '/');
    const html = await res.text();
    eq(res.status, 200, 'главная отвечает 200');
    ok(/Игротека/.test(html) && /id="collection"/.test(html), 'по корню отдаётся хаб');
    ok(/junqi\.html\?mode=ai/.test(html) && /app\.html/.test(html), 'на хабе обе игры доступны');
    ok(!/id="gameScreen"/.test(html), 'по корню не сразу открывается сетевая игра');
    const csp = res.headers.get('content-security-policy') || '';
    ok(csp.includes("script-src 'self'") && !csp.includes("script-src 'self' 'unsafe-inline'"),
      'CSP хаба не разрешает встроенные скрипты');
  }

  {
    const res = await fetch(base + '/index.html');
    const html = await res.text();
    ok(/id="collection"/.test(html), '/index.html тоже отдаёт хаб');
  }

  {
    const res = await fetch(base + '/index.html?room=ABCDEF');
    const html = await res.text();
    ok(/id="lobby"/.test(html) && /id="gameScreen"/.test(html), 'старая ссылка ?room= открывает сетевой клиент');
    ok(!/id="collection"/.test(html), 'в сетевом клиенте нет хаба');
  }

  {
    const res = await fetch(base + '/app.html');
    const html = await res.text();
    ok(/id="lobby"/.test(html), '/app.html отдаёт сетевой клиент');
  }

  {
    const res = await fetch(base + '/junqi.html');
    const html = await res.text();
    eq(res.status, 200, '/junqi.html отдаётся сервером');
    ok(/id="board"/.test(html) && /id="mode"/.test(html), 'одиночная игра на месте');
    const csp = res.headers.get('content-security-policy') || '';
    ok(csp.includes("script-src 'self' 'unsafe-inline' blob:"), 'одиночной игре разрешён встроенный скрипт');
    ok(csp.includes('worker-src blob:'), 'одиночной игре разрешён Blob-Worker');
  }

  for (const asset of [
    '/hub.css', '/hub.js', '/i18n.js', '/sw.js',
    '/hub-board-bamboo.png', '/hub-board-brass.png',
    '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png',
  ]) {
    const res = await fetch(base + asset);
    eq(res.status, 200, 'ассет отдаётся: ' + asset);
    await res.arrayBuffer();
  }
} finally {
  await app.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
