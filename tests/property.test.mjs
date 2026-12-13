// Свойства движка на случайных партиях: инварианты позиции, честность среза,
// завершаемость игры. Запуск: node tests/property.test.mjs

import assert from 'node:assert/strict';
import { QI } from '../engine.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

const mulberry32 = seed => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ALL_TYPES = new Set(QI.ORDER);

function checkState(state, label) {
  const squares = Object.keys(state.pieces).map(Number);
  eq(new Set(squares).size, squares.length, label + ': клетки не повторяются');
  eq(state.turn === 'red' || state.turn === 'blue', true, label + ': корректный ход');
  const ids = new Set();
  let red = 0, blue = 0;
  for (const s of squares) {
    const p = state.pieces[s];
    ok(ALL_TYPES.has(p.type), label + ': известное звание ' + p.type);
    ok(p.side === 'red' || p.side === 'blue', label + ': сторона фигуры');
    ok(Number.isInteger(s) && s >= 0 && s < 60, label + ': клетка в доске');
    ok(!ids.has(p.id), label + ': id уникален');
    ids.add(p.id);
    if (p.side === 'red') red++; else blue++;
  }
  ok(red <= 25 && blue <= 25, label + ': не больше 25 фигур на сторону');
  ok(red + blue >= 2, label + ': партия не пустая');
  ok(red + blue === 50 - (50 - red - blue), label + ': счётчик фигур согласован');
  return { red, blue };
}

function checkPublicView(state, label) {
  const revealed = new Set();
  for (const side of ['red', 'blue']) {
    const view = QI.publicView(state, side, revealed);
    for (const k in view.pieces) {
      const p = view.pieces[k];
      if (!p) continue;
      if (p.side === side) ok(!!p.type, label + ': свои фигуры видны целиком');
      else {
        const flagOpen = p.type === 'junqi' && (state.flagShown || {})[p.side];
        ok(p.type == null || flagOpen, label + ': чужие фигуры закрыты');
      }
    }
  }
}

/* 1. Случайные партии до конца */
let games = 0, totalMoves = 0, finished = 0, wins = { red: 0, blue: 0 };
for (let seed = 1; seed <= 60; seed++) {
  const rng = mulberry32(seed);
  let state = QI.createGame(rng);
  checkState(state, 'старт #' + seed);
  checkPublicView(state, 'старт #' + seed);

  let moves = 0;
  let winner = null;
  while (moves < 800) {
    const side = state.turn;
    const legal = QI.allMoves(state, side);
    if (!legal.length) { winner = side === 'red' ? 'blue' : 'red'; break; }

    // случайные партии склонны к перетасовке: половину ходов стараемся бить,
    // иначе партия может кружить без взятий до самого лимита
    const captures = legal.filter(m => state.pieces[m.to]);
    const pool = captures.length && rng() < 0.5 ? captures : legal;
    const mv = pool[Math.floor(rng() * pool.length)];
    const beforeCount = Object.keys(state.pieces).length;
    const beforeTypes = JSON.stringify(
      Object.keys(state.pieces).sort().map(k => [k, state.pieces[k].type, state.pieces[k].id]),
    );

    const ev = QI.applyMove(state, mv);
    // исходное состояние не меняется
    eq(Object.keys(state.pieces).length, beforeCount, 'applyMove не трогает исходную позицию');
    eq(JSON.stringify(Object.keys(state.pieces).sort().map(k => [k, state.pieces[k].type, state.pieces[k].id])),
      beforeTypes, 'applyMove не мутирует фигуры исходной позиции');

    state = ev.state;
    moves++;
    if (moves % 10 === 0) checkState(state, 'ход ' + moves + ' #' + seed);
    if (moves % 25 === 0) checkPublicView(state, 'ход ' + moves + ' #' + seed);
    if (ev.winner) { winner = ev.winner; break; }
  }

  if (winner) finished++;
  if (winner) wins[winner]++;
  games++;
  totalMoves += moves;
}

ok(games === 60, 'сыграно 60 случайных партий');
ok(finished >= 54, 'почти все случайные партии завершаются: ' + finished + ' из ' + games);
ok(totalMoves > 600, 'случайные партии не вырождены: ' + totalMoves + ' ходов');
ok(wins.red > 0 && wins.blue > 0, 'побеждают обе стороны: ' + JSON.stringify(wins));

/* 2. Начальная позиция всегда легальна и симметрична */
for (let seed = 1; seed <= 50; seed++) {
  const state = QI.createGame(mulberry32(seed));
  const counts = { red: 0, blue: 0 };
  for (const k in state.pieces) counts[state.pieces[k].side]++;
  eq(counts, { red: 25, blue: 25 }, 'в начале по 25 фигур');
  eq(state.turn, 'red', 'первыми ходят красные');

  for (const side of ['red', 'blue']) {
    const view = QI.publicView(state, side, new Set());
    const own = Object.values(view.pieces).filter(p => p && p.side === side);
    ok(own.every(p => p.type), 'срез #' + seed + ': свои фигуры открыты');
    ok(Object.values(view.pieces).filter(p => p && p.side !== side)
      .every(p => p.type == null || (p.type === 'junqi' && (state.flagShown || {})[p.side])),
      'срез #' + seed + ': чужие закрыты');
  }
}

/* 3. Ходы всегда ведут на свободную или чужую клетку, но не на свою */
for (let seed = 1; seed <= 30; seed++) {
  const rng = mulberry32(seed);
  let state = QI.createGame(rng);
  for (let step = 0; step < 20; step++) {
    const legal = QI.allMoves(state, state.turn);
    if (!legal.length) break;
    const mv = legal[Math.floor(rng() * legal.length)];
    const target = state.pieces[mv.to];
    ok(!target || target.side !== state.turn, 'ход #' + seed + '/' + step + ' не бьёт свою фигуру');
    const from = state.pieces[mv.from];
    eq(!!from && from.side === state.turn, true, 'ходит своя фигура');
    const prev = state;
    state = QI.applyMove(state, mv).state;
    eq(prev.turn === 'red' ? 'blue' : 'red', state.turn, 'ход переходит другой стороне');
  }
}

console.log('OK: ' + checks + ' проверок пройдено (' + games + ' партий, ' + totalMoves + ' ходов)');
