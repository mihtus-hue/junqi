// Мобильная вёрстка: доска целиком в экране вместе с основными кнопками,
// на всех проверяемых разрешениях; касание; читаемость обозначений.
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

const SIZES = [
  { w: 360, h: 640, name: '360×640', minCell: 32 },
  { w: 390, h: 844, name: '390×844', minCell: 40 },
  { w: 430, h: 932, name: '430×932', minCell: 44 },
  { w: 768, h: 1024, name: 'планшет 768×1024', minCell: 50 },
  { w: 1024, h: 768, name: 'планшет 1024×768', minCell: 50 },
  { w: 844, h: 390, name: 'телефон 844×390', minCell: 26 },
];

const page = await launch({ width: 390, height: 844, mobile: true, scale: 2, url: PAGE });
const { evaluate, waitFor, sleep, shot, send } = page;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница загрузилась на телефоне');

  const layout = await evaluate(`(() => {
    const board = document.querySelector('.board').getBoundingClientRect();
    const piece = document.querySelector('.cell .piece').getBoundingClientRect();
    const btn = document.getElementById('btn-start').getBoundingClientRect();
    return {
      vw: innerWidth,
      scrollW: document.documentElement.scrollWidth,
      board: { w: Math.round(board.width), h: Math.round(board.height), bottom: Math.round(board.bottom) },
      piece: { w: Math.round(piece.width), h: Math.round(piece.height) },
      cell: Math.round(board.width / 5),
      btnH: Math.round(btn.height),
      btnBottom: Math.round(btn.bottom),
      vh: innerHeight,
      mobileClass: matchMedia('(max-width:700px)').matches,
      dpr: devicePixelRatio,
    };
  })()`);

  eq(layout.mobileClass, true, 'включились мобильные стили');
  ok(layout.scrollW <= layout.vw + 1, 'нет горизонтальной прокрутки: ' + layout.scrollW + ' vs ' + layout.vw);
  ok(layout.board.w <= layout.vw - 8, 'доска помещается по ширине: ' + layout.board.w);
  ok(layout.board.bottom <= layout.vh + 1, 'доска помещается по высоте: ' + layout.board.bottom + ' / ' + layout.vh);
  ok(layout.btnBottom <= layout.vh + 1, 'кнопка старта видна без прокрутки: ' + layout.btnBottom);
  const ratio = layout.board.h / layout.board.w;
  ok(ratio > 2.35 && ratio < 2.45, 'пропорции доски 5×12 сохранены: ' + ratio.toFixed(2));
  ok(layout.cell >= 40, 'клетки крупные: ' + layout.cell + ' px');
  ok(layout.piece.w >= 30 && layout.piece.h >= 30, 'фигура занимает большую часть клетки: ' + layout.piece.w + '×' + layout.piece.h);
  ok(layout.btnH >= 38, 'кнопки не меньше 38 px: ' + layout.btnH);
  eq(layout.dpr, 2, 'плотность экрана учтена');

  // читаемость всех трёх систем обозначений
  for (const mode of ['numeric', 'graphic', 'chinese']) {
    await evaluate(`(() => {
      const s = document.getElementById('notation');
      s.value = '${mode}';
      s.dispatchEvent(new Event('change'));
      return true;
    })()`);
    await sleep(200);
    const mark = await evaluate(`(() => {
      const piece = document.querySelector('.cell .piece:not(.back)');
      const face = piece.querySelector('.face svg, .sym svg');
      const hanzi = piece.querySelector('.hanzi');
      const b = piece.getBoundingClientRect();
      const f = face ? face.getBoundingClientRect() : null;
      const h = hanzi ? hanzi.getBoundingClientRect() : null;
      return {
        mode: '${mode}',
        piece: Math.round(b.width),
        face: f ? Math.round(Math.min(f.width, f.height)) : 0,
        hanzi: h ? Math.round(h.height) : 0,
        fontSize: hanzi ? Math.round(parseFloat(getComputedStyle(hanzi).fontSize)) : 0,
      };
    })()`);
    if (mode === 'chinese') {
      ok(mark.fontSize >= 13, 'иероглифы читаются: ' + mark.fontSize + ' px');
    } else {
      ok(mark.face >= mark.piece * 0.55, mode + ': значок занимает клетку (' + mark.face + '/' + mark.piece + ')');
    }
  }
  await evaluate(`(() => {
    const s = document.getElementById('notation');
    s.value = 'numeric';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);

  // ход касанием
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
  await waitFor(`!window.__junqi.S.busy`, 8000);
  await evaluate(`window.scrollTo(0, 0)`);
  await shot(path.join(ROOT, 'docs', 'mobile.png'));
  const basePieces = await evaluate(`document.querySelectorAll('.cell .piece').length`);

  // основные разрешения: доска + кнопки целиком в экране
  for (const s of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: s.w, height: s.h, deviceScaleFactor: 2, mobile: true,
      screenWidth: s.w, screenHeight: s.h,
    });
    await sleep(350);
    const m = await evaluate(`(() => {
      const r = el => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
      const S = window.__junqi.S;
      return {
        vw: innerWidth, vh: innerHeight,
        sw: document.documentElement.scrollWidth,
        board: r(document.getElementById('board')),
        header: r(document.querySelector('header.top')),
        status: r(document.querySelector('.status-card')),
        btns: r(document.querySelector('.card.controls .btns')),
        resign: r(document.getElementById('btn-resign')),
        hint: r(document.getElementById('btn-hint')),
        panel: r(document.querySelector('.panel')),
        flex: getComputedStyle(document.querySelector('.wrap')).flexDirection,
        pieces: document.querySelectorAll('.cell .piece').length,
      };
    })()`);
    const cell = m.board.w / 5;
    const portrait = m.vh >= m.vw;
    ok(m.sw <= m.vw + 1, s.name + ': нет горизонтальной прокрутки');
    ok(m.board.bottom <= m.vh + 1, s.name + ': доска влезает по высоте (' + m.board.bottom + '/' + m.vh + ')');
    ok(m.board.w <= m.vw - 6, s.name + ': доска не шире экрана');
    ok(cell >= s.minCell, s.name + ': клетка не мельче ' + s.minCell + ' px (' + cell.toFixed(1) + ')');
    const ratio = m.board.h / m.board.w;
    ok(ratio > 2.35 && ratio < 2.45, s.name + ': пропорции 5×12 (' + ratio.toFixed(2) + ')');
    ok(m.resign.bottom <= m.vh + 1, s.name + ': «Сдаться» видна (' + m.resign.bottom + '/' + m.vh + ')');
    ok(m.hint.bottom <= m.vh + 1, s.name + ': «Подсказка» видна');
    ok(m.resign.h >= 34, s.name + ': кнопки не мельче 34 px');
    ok(m.header.h <= 46, s.name + ': шапка компактная (' + m.header.h + ' px)');
    ok(m.board.y >= m.header.bottom - 1, s.name + ': доска не налезает на шапку');
    ok(m.pieces === basePieces, s.name + ': число фигур не меняется при смене размера (' + m.pieces + ')');
    if (portrait) {
      ok(m.flex === 'column', s.name + ': в портрете панель под доской');
      ok(m.panel.y >= m.board.bottom, s.name + ': панель ниже доски');
    } else {
      ok(m.flex === 'row', s.name + ': в ландшафте панель сбоку');
    }
    // кнопки не перекрывают доску
    ok(m.btns.x >= m.board.right - 1 || m.btns.y >= m.board.bottom - 1, s.name + ': кнопки не перекрывают доску');
  }

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
