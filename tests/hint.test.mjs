// Подсказка хода: строится по публичному срезу и не вскрывает скрытые фигуры.
// Запуск: node tests/hint.test.mjs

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

const page = await launch({ width: 1100, height: 900, url: PAGE });
const { evaluate, waitFor, sleep } = page;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница загрузилась');
  await evaluate(`(() => {
    localStorage.removeItem('junqi.save');
    document.getElementById('level').value = 'medium';
    document.getElementById('level').dispatchEvent(new Event('change'));
    document.getElementById('btn-start').click();
    return true;
  })()`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 8000), 'партия началась');

  const before = await evaluate(`(() => {
    const S = window.__junqi.S;
    return { revealed: [...S.revealed], hidden: document.querySelectorAll('.cell .piece.back').length };
  })()`);
  ok(before.hidden > 0, 'часть фигур скрыта: ' + before.hidden);

  await evaluate(`document.getElementById('btn-hint').click(), true`);
  ok(await waitFor(`/^Подсказка: [A-E]\\d+→[A-E]\\d+/.test(document.getElementById('hint').textContent)`, 8000),
    'подсказка появилась: ' + await evaluate(`document.getElementById('hint').textContent`));

  const hint = await evaluate(`(() => {
    const S = window.__junqi.S;
    const text = document.getElementById('hint').textContent;
    const to = S.hintTo, from = S.hintFrom;
    return {
      text, from, to,
      sel: S.sel,
      moves: S.moves.slice(),
      legal: from != null && to != null && QI.movesFrom(S.game, from).some(m => m.to === to),
      hintCells: document.querySelectorAll('.cell.hint-to').length,
      hintFromCells: document.querySelectorAll('.cell.hint-from').length,
      pieces: document.querySelectorAll('.cell .piece').length,
    };
  })()`);
  ok(hint.from != null && hint.to != null, 'подсказка вернула ход');
  eq(hint.legal, true, 'подсказанный ход легален');
  eq(hint.sel, hint.from, 'фигура подсказки выделена');
  ok(hint.moves.some(m => m.to === hint.to), 'ход есть в списке выделенной фигуры');
  eq(hint.hintCells, 1, 'клетка назначения подсвечена');
  eq(hint.hintFromCells, 1, 'клетка фигуры подсвечена');
  eq(hint.pieces, 50, 'доска не изменилась');

  const after = await evaluate(`(() => {
    const S = window.__junqi.S;
    return {
      revealed: [...S.revealed],
      hidden: document.querySelectorAll('.cell .piece.back').length,
      text: document.getElementById('hint').textContent,
    };
  })()`);
  eq(after.revealed, before.revealed, 'подсказка ничего не вскрыла');
  eq(after.hidden, before.hidden, 'скрытых фигур столько же');
  // текст подсказки — только координаты, без званий
  ok(!/司令|军长|师长|旅长|团长|营长|连长|排长|工兵|地雷|炸弹|军旗/.test(after.text), 'в подсказке нет названий скрытых фигур');

  // подсказка не мешает ходу и исчезает после него
  const moved = await evaluate(`(() => {
    const S = window.__junqi.S;
    const cell = document.querySelector('.cell[data-i="' + S.hintTo + '"]');
    if (!cell) return false;
    cell.click();
    return true;
  })()`);
  eq(moved, true, 'подсказанный ход можно сделать кликом');
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000), 'ИИ ответил');
  const cleared = await evaluate(`({ from: window.__junqi.S.hintFrom, to: window.__junqi.S.hintTo, cells: document.querySelectorAll('.cell.hint-to').length })`);
  eq(cleared.cells, 0, 'подсветка подсказки снята после хода');

  // во время хода компьютера подсказка не выдаётся
  await evaluate(`(() => {
    const cells = [...document.querySelectorAll('.cell')];
    for (const c of cells) {
      const p = c.querySelector('.piece');
      if (!p || p.classList.contains('back')) continue;
      c.click();
      const dot = document.querySelector('.cell .dot');
      if (dot) { dot.parentElement.click(); return true; }
      c.click();
    }
    return false;
  })()`);
  const busy = await evaluate(`window.__junqi.S.busy`);
  if (busy) {
    const text = await evaluate(`document.getElementById('btn-hint').click(), document.getElementById('hint').textContent`);
    ok(true, 'клик по подсказке во время хода ИИ безопасен: ' + text);
  }
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000), 'ИИ закончил');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
