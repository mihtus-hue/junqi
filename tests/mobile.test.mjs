// Мобильная вёрстка: доска на всю ширину, нет горизонтальной прокрутки,
// крупные кнопки, ход делается касанием.
// Запуск: node tests/mobile.test.mjs

import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file:///' + path.join(ROOT, 'junqi.html').replace(/\\/g, '/') + '?lang=ru';

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

const page = await launch({ width: 390, height: 844, mobile: true, scale: 2, url: PAGE });
const { evaluate, waitFor, shot } = page;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница загрузилась на телефоне');

  const layout = await evaluate(`(() => {
    const board = document.querySelector('.board').getBoundingClientRect();
    const piece = document.querySelector('.cell .piece').getBoundingClientRect();
    const btn = document.getElementById('btn-start').getBoundingClientRect();
    return {
      vw: innerWidth,
      scrollW: document.documentElement.scrollWidth,
      board: { w: Math.round(board.width), h: Math.round(board.height), left: Math.round(board.left) },
      piece: { w: Math.round(piece.width), h: Math.round(piece.height) },
      btnH: Math.round(btn.height),
      btnW: Math.round(btn.width),
      dpr: devicePixelRatio,
      mobileClass: matchMedia('(max-width:700px)').matches,
    };
  })()`);

  eq(layout.mobileClass, true, 'включились мобильные стили');
  ok(layout.scrollW <= layout.vw + 1, 'нет горизонтальной прокрутки: ' + layout.scrollW + ' vs ' + layout.vw);
  ok(layout.board.w <= layout.vw - 8, 'доска помещается в экран: ' + layout.board.w);
  ok(layout.board.w >= 300, 'доска использует ширину экрана: ' + layout.board.w);
  const ratio = layout.board.h / layout.board.w;
  ok(ratio > 2.2 && ratio < 2.6, 'пропорции доски 5×12: ' + ratio.toFixed(2));
  ok(layout.piece.w >= 55 && layout.piece.h >= 55, 'клетки крупные: ' + layout.piece.w + '×' + layout.piece.h);
  ok(layout.btnH >= 38, 'кнопки не меньше 38 px: ' + layout.btnH);
  eq(layout.dpr, 2, 'плотность экрана учтена');

  // ход касанием: выбираем свою фигуру и целевую клетку
  await evaluate(`document.getElementById('btn-start').click(), true`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 8000), 'партия началась');
  const moved = await evaluate(`(async () => {
    const cells = [...document.querySelectorAll('.cell')];
    for (const c of cells) {
      const p = c.querySelector('.piece');
      if (!p || p.classList.contains('back')) continue;
      c.click();
      if (document.querySelector('.cell.sel .piece')) {
        const dot = document.querySelector('.cell .dot');
        if (dot) { dot.parentElement.click(); return true; }
        c.click();
      }
    }
    return false;
  })()`);
  ok(moved, 'ход делается касанием');
  ok(await waitFor(`document.querySelectorAll('#log .e').length >= 2`, 10000), 'журнал обновился после хода');

  await evaluate(`window.scrollTo(0, 0)`);
  await shot(path.join(ROOT, 'docs', 'mobile.png'));
  await page.send('Page.captureScreenshot', { format: 'png' });

  // альбомная ориентация: ничего не должно вылезать за экран
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: 844, height: 390, deviceScaleFactor: 2, mobile: true, screenWidth: 844, screenHeight: 390,
  });
  await page.sleep(300);
  const land = await evaluate(`(() => ({
    vw: innerWidth,
    scrollW: document.documentElement.scrollWidth,
    boardW: Math.round(document.querySelector('.board').getBoundingClientRect().width),
  }))()`);
  ok(land.scrollW <= land.vw + 1, 'альбомная ориентация без прокрутки: ' + land.scrollW + ' vs ' + land.vw);
  ok(land.boardW <= land.vw, 'доска помещается по ширине в альбомной ориентации');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
