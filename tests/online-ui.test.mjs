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

const page = await launch({ width: 900, height: 1000, url: `http://127.0.0.1:${port}/?lang=ru` });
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

  // второй игрок заходит по ссылке — партия начинается, на доске появляются фигуры
  const page2 = await launch({ width: 900, height: 900, url: `${link}&lang=ru` });
  try {
    ok(await page2.waitFor(`document.querySelectorAll('.piece').length >= 40`, 10000),
      'второй игрок подключился, фигуры на доске');
  } finally {
    await page2.close();
  }
  ok(await waitFor(`document.querySelectorAll('.piece').length >= 40`, 5000), 'фигуры видны и у первого игрока');

  // переключение языка
  const before = await evaluate(`({
    lang: document.documentElement.lang,
    resign: document.getElementById('btn-resign').textContent,
    status: document.getElementById('status').textContent,
    htmlLang: document.documentElement.lang,
  })`);
  eq(before.lang, 'ru', 'по умолчанию русский');
  await evaluate(`(() => {
    const s = document.getElementById('langSel');
    s.value = 'en';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);
  const after = await evaluate(`({
    lang: document.documentElement.lang,
    resign: document.getElementById('btn-resign').textContent,
    legend: document.getElementById('legend').textContent,
    sel: document.getElementById('langSel').value,
    stored: localStorage.getItem('junqi.lang'),
  })`);
  eq(after.lang, 'en', 'язык документа переключился');
  eq(after.resign, 'Resign', 'кнопка стала английской: ' + after.resign);
  ok(/Rank/.test(after.legend), 'таблица званий на английском');
  eq(after.sel, 'en', 'переключатель показывает английский');
  eq(after.stored, 'en', 'выбор языка запомнен');

  // китайский интерфейс онлайн-клиента и обозначения фигур
  await evaluate(`(() => {
    const s = document.getElementById('langSel');
    s.value = 'zh';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(250);
  const zh = await evaluate(`({
    lang: document.documentElement.lang,
    resign: document.getElementById('btn-resign').textContent,
    legend: document.getElementById('legend').textContent,
    status: document.getElementById('status').textContent,
  })`);
  eq(zh.lang, 'zh-CN', 'китайский включился онлайн');
  eq(zh.resign, '认输', 'кнопка «认输»: ' + zh.resign);
  ok(/司令/.test(zh.legend), 'звания на китайском онлайн');

  await evaluate(`(() => {
    const s = document.getElementById('notation');
    s.value = 'chinese';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(250);
  const hanzi = await evaluate(`({
    faces: document.querySelectorAll('.piece .hanzi').length,
    stored: localStorage.getItem('junqi.notation'),
  })`);
  ok(hanzi.faces >= 15, 'иероглифы на доске онлайн: ' + hanzi.faces);
  eq(hanzi.stored, 'chinese', 'обозначения онлайн запомнены');

  await evaluate(`(() => {
    const s = document.getElementById('langSel');
    s.value = 'ru';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);
  const back = await evaluate(`({ lang: document.documentElement.lang, resign: document.getElementById('btn-resign').textContent })`);
  eq(back.lang, 'ru', 'вернулись на русский');
  eq(back.resign, 'Сдаться', 'кнопка снова русская');

  // мобильная вёрстка и базовая доступность онлайн-клиента
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844,
  });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await sleep(500);
  const mob = await evaluate(`(() => {
    const b = document.getElementById('board').getBoundingClientRect();
    const btn = document.getElementById('btn-resign').getBoundingClientRect();
    const lang = document.querySelector('.lang-fixed').getBoundingClientRect();
    const pill = document.getElementById('roomPill').getBoundingClientRect();
    const cells = [...document.querySelectorAll('.cell')];
    return {
      vw: innerWidth,
      sw: document.documentElement.scrollWidth,
      boardW: Math.round(b.width),
      btnH: Math.round(btn.height),
      overlap: !(lang.right < pill.left || lang.left > pill.right || lang.bottom < pill.top || lang.top > pill.bottom),
      cells: cells.length,
      focusable: cells.filter(c => c.tabIndex === 0).length,
      labeled: cells.filter(c => (c.getAttribute('aria-label') || '').length > 0).length,
      statusLive: document.getElementById('status').getAttribute('aria-live'),
      logRole: document.getElementById('log').getAttribute('role'),
    };
  })()`);
  ok(mob.sw <= mob.vw + 1, 'онлайн на телефоне без горизонтальной прокрутки: ' + mob.sw + ' / ' + mob.vw);
  ok(mob.boardW >= 280 && mob.boardW <= mob.vw - 8, 'доска вписывается в экран: ' + mob.boardW);
  ok(mob.btnH >= 36, 'кнопки удобны для пальца: ' + mob.btnH);
  eq(mob.overlap, false, 'переключатель языка не перекрывает номер комнаты');
  eq(mob.cells, 60, 'онлайн-доска из 60 клеток');
  eq(mob.focusable, 60, 'клетки доступны с клавиатуры');
  eq(mob.labeled, 60, 'у клеток есть подписи');
  eq(mob.statusLive, 'polite', 'статус озвучивается');
  eq(mob.logRole, 'log', 'журнал размечен как log');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
  server.kill();
}

console.log('OK: ' + checks + ' проверок пройдено');
