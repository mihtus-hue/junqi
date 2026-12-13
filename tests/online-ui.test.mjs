// Онлайн-клиент: QR приглашения и переключение языка.
// Запуск: node tests/online-ui.test.mjs

import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

const port = 8123 + Math.floor(Math.random() * 500);
const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(port), DB_FILE: ':memory:' },
  stdio: 'ignore',
});

let up = false;
for (let i = 0; i < 100 && !up; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    up = res.ok;
  } catch { /* ещё поднимается */ }
  if (!up) await new Promise(r => setTimeout(r, 100));
}
ok(up, 'сервер поднялся');

const page = await launch({ width: 900, height: 1000, url: `http://127.0.0.1:${port}/` });
try {
  const { evaluate, waitFor, sleep } = page;
  ok(await waitFor(`!!document.getElementById('lobby')`, 8000), 'лобби открылось');

  // создаём комнату
  await evaluate(`(() => {
    document.getElementById('name').value = 'Тестер';
    document.getElementById('btn-create').click();
    return true;
  })()`);
  ok(await waitFor(`!!document.getElementById('roomLink').value`, 8000), 'комната создана');
  const link = await evaluate(`document.getElementById('roomLink').value`);
  ok(/\?room=[A-Z0-9]{6}/.test(link), 'ссылка содержит код комнаты: ' + link);

  // QR-код
  await evaluate(`document.getElementById('btn-qr').click(), true`);
  ok(await waitFor(`document.getElementById('qrOverlay').classList.contains('show')`, 4000), 'оверлей QR открылся');
  const qr = await evaluate(`(() => {
    const c = document.getElementById('qrCanvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60) dark++;
    return { dark, total: d.length / 4, link: document.getElementById('qrLink').textContent };
  })()`);
  ok(qr.dark > 300, 'на QR-канве есть тёмные модули: ' + qr.dark);
  ok(qr.dark < qr.total * 0.6, 'QR не залит целиком');
  eq(qr.link, link, 'в QR та же ссылка');
  await evaluate(`document.getElementById('btn-qr-close').click(), true`);
  ok(await waitFor(`!document.getElementById('qrOverlay').classList.contains('show')`, 3000), 'оверлей закрылся');

  // переключение языка
  const before = await evaluate(`({
    lang: document.documentElement.lang,
    resign: document.getElementById('btn-resign').textContent,
    status: document.getElementById('status').textContent,
    htmlLang: document.documentElement.lang,
  })`);
  eq(before.lang, 'ru', 'по умолчанию русский');
  await evaluate(`document.getElementById('btn-lang').click(), true`);
  await sleep(200);
  const after = await evaluate(`({
    lang: document.documentElement.lang,
    resign: document.getElementById('btn-resign').textContent,
    legend: document.getElementById('legend').textContent,
    btn: document.getElementById('btn-lang').textContent,
    stored: localStorage.getItem('junqi.lang'),
  })`);
  eq(after.lang, 'en', 'язык документа переключился');
  eq(after.resign, 'Resign', 'кнопка стала английской: ' + after.resign);
  ok(/Rank/.test(after.legend), 'таблица званий на английском');
  eq(after.btn, 'RU', 'кнопка предлагает вернуть русский');
  eq(after.stored, 'en', 'выбор языка запомнен');

  await evaluate(`document.getElementById('btn-lang').click(), true`);
  await sleep(200);
  const back = await evaluate(`({ lang: document.documentElement.lang, resign: document.getElementById('btn-resign').textContent })`);
  eq(back.lang, 'ru', 'вернулись на русский');
  eq(back.resign, 'Сдаться', 'кнопка снова русская');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
  server.kill();
}

console.log('OK: ' + checks + ' проверок пройдено');
