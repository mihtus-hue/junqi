// Трейл последнего хода: координаты SVG, ходы своих и ИИ, очистка при отмене.
// Запуск: node tests/trail.test.mjs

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

const page = await launch({ width: 390, height: 844, mobile: true, scale: 2, url: PAGE });
const { evaluate, waitFor, sleep } = page;

const ALIGN = `(path) => {
  const b = document.getElementById('board').getBoundingClientRect();
  const poly = document.querySelector('#trail polyline');
  if (!poly) return { ok: false };
  const pts = Array.from(poly.points).map(q => ({
    x: b.left + q.x / 500 * b.width,
    y: b.top + q.y / 800 * b.height,
  }));
  const exp = path.map(i => {
    const col = (i % 5) + 1, row = Math.floor(i / 5) + 1;
    return {
      x: b.left + (col - 0.5) / 5 * b.width,
      y: b.top + (row - 0.5) / 12 * b.height,
    };
  });
  const max = Math.max(...pts.map((q, i) => Math.hypot(q.x - exp[i].x, q.y - exp[i].y)));
  return { ok: true, max, count: pts.length, points: poly.getAttribute('points'), path };
}`;

try {
  ok(await waitFor(`!!document.querySelector('.cell .piece')`, 10000), 'страница загрузилась');
  await evaluate(`(() => {
    document.getElementById('level').value = 'easy';
    document.getElementById('btn-start').click();
    return true;
  })()`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 10000), 'партия началась');

  const own = await evaluate(`(() => {
    const S = window.__junqi.S;
    const cells = () => [...document.querySelectorAll('.cell')];
    for (let i = 0; i < 60; i++) {
      const p = S.game.pieces[i];
      if (!p || p.side !== 'red') continue;
      cells()[i].click();
      if (S.sel !== i || !S.moves.length) continue;
      const mv = S.moves.find(m => !m.capture) || S.moves[0];
      cells()[mv.to].click();
      return { path: mv.path, align: (${ALIGN})(mv.path) };
    }
    return null;
  })()`);
  ok(own && own.align.ok, 'после своего хода трейл нарисован');
  ok(own && own.path.length >= 2, 'у хода есть маршрут');
  ok(own && own.align.max < 2.5, 'трейл своего хода совпадает с клетками: ' + (own && own.align.max));

  ok(await waitFor(`window.__junqi.S.lastMoveInfo &&
    window.__junqi.S.lastMoveInfo.side === 'blue' &&
    !window.__junqi.S.busy`, 10000), 'ИИ ответил');
  await sleep(100);
  const ai = await evaluate(`(() => {
    const S = window.__junqi.S;
    const path = S.lastMoveInfo && S.lastMoveInfo.path;
    return path ? { path, align: (${ALIGN})(path) } : null;
  })()`);
  ok(ai && ai.align.ok, 'после хода ИИ трейл нарисован');
  ok(ai && ai.align.max < 2.5, 'трейл хода ИИ совпадает с клетками: ' + (ai && ai.align.max));

  await evaluate(`document.getElementById('btn-undo').click(), true`);
  ok(await waitFor(`!window.__junqi.S.lastMoveInfo`, 5000), 'ход отменён');
  ok(await evaluate(`!document.querySelector('#trail polyline')`), 'после отмены трейл очищен');

  assert.equal(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
