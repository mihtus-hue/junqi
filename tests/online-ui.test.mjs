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

const page = await launch({ width: 900, height: 1000, url: `http://127.0.0.1:${port}/app.html?lang=ru` });
try {
  const { evaluate, waitFor, sleep } = page;
  ok(await waitFor(`!!document.getElementById('lobby')`, 8000), 'лобби открылось');
  const lobbyMode = await evaluate(`(() => ({
    value: document.getElementById('mode').value,
    options: [...document.querySelectorAll('#mode option')].map(o => o.value),
  }))()`);
  eq(lobbyMode.value, 'referee', 'в лобби по умолчанию выбрана закрытая партия');
  eq(lobbyMode.options, ['open', 'hidden', 'referee'], 'в лобби есть все три режима');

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
  ok((await evaluate(`document.getElementById('onlineMode').textContent`)).includes('закрытая'),
    'в шапке партии показан закрытый режим');
  const coords = await evaluate(`(() => {
    const text = sel => [...document.querySelectorAll(sel + ' span')].map(s => s.textContent).join('');
    return { top: text('#coordsTop'), bottom: text('#coordsBottom'), left: text('#coordsLeft'), right: text('#coordsRight') };
  })()`);
  eq(coords.top, 'ABCDE', 'координаты сверху в онлайне');
  eq(coords.bottom, 'ABCDE', 'координаты снизу в онлайне');
  eq(coords.left + coords.right, '123456789101112123456789101112', 'координаты рядов в онлайне');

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

  // мобильная вёрстка и доступность онлайн-клиента на разных экранах
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const SIZES = [
    { w: 360, h: 640, name: '360×640', minCell: 34 },
    { w: 390, h: 844, name: '390×844', minCell: 38 },
    { w: 430, h: 932, name: '430×932', minCell: 40 },
    { w: 768, h: 1024, name: 'планшет 768×1024', minCell: 50 },
    { w: 1024, h: 768, name: 'планшет 1024×768', minCell: 50 },
    { w: 844, h: 390, name: 'телефон 844×390', minCell: 26 },
  ];
  for (const s of SIZES) {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: s.w, height: s.h, deviceScaleFactor: 2, mobile: true, screenWidth: s.w, screenHeight: s.h,
    });
    await sleep(400);
    const mob = await evaluate(`(() => {
      const r = el => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
      const cells = [...document.querySelectorAll('.cell')];
      return {
        vw: innerWidth, vh: innerHeight,
        sw: document.documentElement.scrollWidth,
        board: r(document.getElementById('board')),
        status: r(document.querySelector('.status-card')),
        btns: r(document.querySelector('.panel .card.controls .btns')),
        resign: r(document.getElementById('btn-resign')),
        panel: r(document.querySelector('.panel')),
        flex: getComputedStyle(document.querySelector('.wrap')).flexDirection,
        cells: cells.length,
        focusable: cells.filter(c => c.tabIndex === 0).length,
        labeled: cells.filter(c => (c.getAttribute('aria-label') || '').length > 0).length,
        statusLive: document.getElementById('status').getAttribute('aria-live'),
        logRole: document.getElementById('log').getAttribute('role'),
      };
    })()`);
    const cell = mob.board.w / 5;
    ok(mob.sw <= mob.vw + 1, s.name + ': онлайн без горизонтальной прокрутки');
    ok(mob.board.bottom <= mob.vh + 1, s.name + ': доска влезает по высоте (' + mob.board.bottom + '/' + mob.vh + ')');
    ok(mob.board.w <= mob.vw - 8, s.name + ': доска не шире экрана');
    ok(cell >= s.minCell, s.name + ': клетка не мельче ' + s.minCell + ' px (' + cell.toFixed(1) + ')');
    const ratio = mob.board.h / mob.board.w;
    ok(ratio > 1.55 && ratio < 1.65, s.name + ': пропорции 5×8 (' + ratio.toFixed(2) + ')');
    ok(mob.status.bottom <= mob.vh + 1, s.name + ': статус виден вместе с доской');
    ok(mob.resign.bottom <= mob.vh + 1, s.name + ': «Сдаться» видна (' + mob.resign.bottom + '/' + mob.vh + ')');
    ok(mob.resign.h >= 34, s.name + ': кнопки не мельче 34 px');
    ok(mob.btns.x >= mob.board.right - 1 || mob.btns.y >= mob.board.bottom - 1, s.name + ': кнопки не перекрывают доску');
    ok(mob.flex === (mob.vh >= mob.vw ? 'column' : 'row'), s.name + ': панель ' + (mob.vh >= mob.vw ? 'под доской' : 'сбоку'));
    eq(mob.cells, 60, s.name + ': онлайн-доска из 60 клеток');
    eq(mob.focusable, 60, s.name + ': клетки доступны с клавиатуры');
    eq(mob.labeled, 60, s.name + ': у клеток есть подписи');
    eq(mob.statusLive, 'polite', s.name + ': статус озвучивается');
    eq(mob.logRole, 'log', s.name + ': журнал размечен как log');
  }

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
  server.kill();
}

console.log('OK: ' + checks + ' проверок пройдено');
