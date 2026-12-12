// Тактические проверки ИИ (полная информация и подсказка о мине).
// Запуск: node tests/tactics.mjs
import { QI } from '../engine.js';
import { AI } from '../ai.js';

const ai = AI(QI);
const rng = (s => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; })(11);

function state(list, turn = 'red') {
  const pieces = {};
  let id = 0;
  for (const [r, c, type, side] of list) pieces[QI.idx(r, c)] = { id: ++id, side, type };
  return { pieces, turn };
}
function viewOf(st, side, open = true) {
  const rev = open
    ? new Set(Object.values(st.pieces).filter(p => p.side !== side).map(p => p.id))
    : new Set();
  return QI.publicView(st, side, rev);
}

let failed = 0;
function check(cond, label) {
  if (!cond) failed++;
  console.log(`  ${cond ? 'OK  ' : 'FAIL'}: ${label}`);
}

function choose(name, st, side = 'red', level = 'hard', opts = {}) {
  const t0 = Date.now();
  const mv = ai.chooseMove({ view: opts.view || viewOf(st, side), side, level, rng, notes: opts.notes || null });
  console.log(`${name}: ${QI.cellName(mv.from)}→${QI.cellName(mv.to)}  (${Date.now() - t0} ms)`);
  return mv;
}

/* 1. Сапёр рядом с известной миной — снимает её */
const mineBoard = [
  [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [11, 2, 'tuanzhang', 'red'], [9, 1, 'lianzhang', 'red'],
  [5, 4, 'gongbing', 'red'],
  [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [5, 5, 'dilei', 'blue'],
  [2, 1, 'tuanzhang', 'blue'], [3, 2, 'lianzhang', 'blue'], [4, 1, 'paizhang', 'blue'],
];
{
  const st = state(mineBoard);
  const mv = choose('сапёр и известная мина', st);
  check(mv.from === QI.idx(5, 4) && mv.to === QI.idx(5, 5), 'сапёр идёт на мину');
}

/* 2. Мина скрыта, но о ней известно из боя (notes) — тоже сапёр */
{
  const st = state(mineBoard);
  const notes = new Map([[QI.idx(5, 5), { mine: true }]]);
  const mv = choose('мина скрыта, но известна', st, 'red', 'hard', { view: viewOf(st, 'red', false), notes });
  check(mv.from === QI.idx(5, 4) && mv.to === QI.idx(5, 5), 'сапёр идёт на известную мину');
}

/* 3. Пехота не бьёт известную мину, когда сапёра нет */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [11, 2, 'tuanzhang', 'red'], [9, 1, 'lianzhang', 'red'],
    [4, 5, 'paizhang', 'red'],
    [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [5, 5, 'dilei', 'blue'],
    [2, 1, 'tuanzhang', 'blue'], [3, 2, 'lianzhang', 'blue'], [4, 1, 'paizhang', 'blue'],
  ]);
  const mv = choose('пехота и мина', st);
  check(!(mv.from === QI.idx(4, 5) && mv.to === QI.idx(5, 5)), 'пехота не бьёт мину');
}

/* 3. Бомба рядом с девяткой: девятка не должна лезть */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [9, 1, 'siling', 'red'],
    [8, 1, 'tuanzhang', 'red'], [7, 5, 'lianzhang', 'red'],
    [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [9, 2, 'zhadan', 'blue'],
    [4, 1, 'lianzhang', 'blue'], [4, 5, 'tuanzhang', 'blue'], [3, 1, 'siling', 'blue'],
  ]);
  const mv = choose('бомба рядом с девяткой', st);
  check(!(mv.from === QI.idx(9, 1) && mv.to === QI.idx(9, 2)), 'девятка не бьёт бомбу');
}

/* 4. Выгодный размен: комдив бьёт майора */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [7, 1, 'shizhang', 'red'], [9, 5, 'lianzhang', 'red'],
    [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [7, 2, 'yingzhang', 'blue'], [4, 3, 'tuanzhang', 'blue'],
  ]);
  const mv = choose('съесть майора', st);
  check(mv.from === QI.idx(7, 1) && mv.to === QI.idx(7, 2), 'комдив берёт майора');
}

/* 5. Невыгодно: лейтенант не лезет на главкома */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [7, 3, 'paizhang', 'red'], [9, 5, 'tuanzhang', 'red'],
    [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [7, 4, 'siling', 'blue'], [4, 5, 'tuanzhang', 'blue'],
  ]);
  const mv = choose('лейтенант против главкома', st);
  check(!(mv.from === QI.idx(7, 3) && mv.to === QI.idx(7, 4)), 'лейтенант не атакует главкома');
}

/* 6. Взять флаг, когда он под ударом */
{
  const st = state([
    [11, 2, 'siling', 'red'], [12, 2, 'junqi', 'blue'], [9, 1, 'tuanzhang', 'blue'], [11, 5, 'lianzhang', 'red'],
  ]);
  const mv = choose('флаг рядом', st);
  check(mv.from === QI.idx(11, 2) && mv.to === QI.idx(12, 2), 'главком берёт флаг');
}

/* 7. Честность: одинаковый срез — одинаковый ход */
{
  const st = state(mineBoard);
  const v1 = viewOf(st, 'red', false);
  const others = Object.entries(st.pieces).filter(([, p]) => p.side === 'blue' && p.type !== 'junqi');
  const clone = { pieces: { ...st.pieces }, turn: 'red' };
  // переставляем типы двух скрытых фигур — срез не меняется
  const [a, b] = others;
  const t = clone.pieces[a[0]].type;
  clone.pieces[a[0]] = { ...clone.pieces[a[0]], type: clone.pieces[b[0]].type };
  clone.pieces[b[0]] = { ...clone.pieces[b[0]], type: t };
  const v2 = viewOf(clone, 'red', false);
  const m1 = ai.chooseMove({ view: v1, side: 'red', level: 'medium', rng: () => 0.42 });
  const m2 = ai.chooseMove({ view: v2, side: 'red', level: 'medium', rng: () => 0.42 });
  check(m1.from === m2.from && m1.to === m2.to, 'закрытая информация не влияет на выбор');
}

/* 9. Скорость и легальность на полной доске */
{
  let st = QI.createGame(rng);
  for (let i = 0; i < 12; i++) {
    const ms = QI.allMoves(st, st.turn);
    if (!ms.length) break;
    st = QI.applyMove(st, ms[Math.floor(rng() * ms.length)]).state;
  }
  const view = QI.publicView(st, 'red', new Set());
  const t0 = Date.now();
  const mv = ai.chooseMove({ view, side: 'red', level: 'hard', rng });
  const dt = Date.now() - t0;
  check(QI.movesFrom(view, mv.from).some(m => m.to === mv.to), 'ход на полной доске легален');
  check(dt < 1500, `сложный уровень укладывается в 1.5 с (${dt} мс)`);
  const t1 = Date.now();
  ai.chooseMove({ view, side: 'red', level: 'easy', rng });
  check(Date.now() - t1 < 300, 'новичок отвечает быстро');
}

console.log(failed === 0 ? '\nИТОГ: все тактические проверки пройдены' : `\nИТОГ: провалов ${failed}`);
process.exit(failed === 0 ? 0 : 1);
