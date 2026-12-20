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
  // в тестовых позициях армии неполные: недостающие фигуры считаем известными погибшими
  const deadKnown = [];
  const enemy = side === 'red' ? 'blue' : 'red';
  const present = {};
  for (const p of Object.values(st.pieces)) if (p.side === enemy) present[p.type] = (present[p.type] || 0) + 1;
  for (const t of QI.ORDER) {
    for (let i = present[t] || 0; i < QI.TYPE[t].n; i++) deadKnown.push(t);
  }
  const mv = ai.chooseMove({
    view: opts.view || viewOf(st, side), side, level, rng,
    notes: opts.notes || null, deadKnown,
    cfg: { ...(opts.cfg || {}), blunder: 0 },
  });
  console.log(`${name}: ${QI.cellName(mv.from)}→${QI.cellName(mv.to)}  (${Date.now() - t0} ms)`);
  return mv;
}

/* 1. Сапёр рядом с известной миной — снимает её */
const mineBoard = [
  [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [10, 3, 'paizhang', 'red'], [9, 3, 'lianzhang', 'red'],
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
    [2, 2, 'siling', 'blue'],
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
  const m1 = ai.chooseMove({ view: v1, side: 'red', level: 'medium', rng: () => 0.42, cfg: { blunder: 0 } });
  const m2 = ai.chooseMove({ view: v2, side: 'red', level: 'medium', rng: () => 0.42, cfg: { blunder: 0 } });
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
  const mv = ai.chooseMove({ view, side: 'red', level: 'hard', rng, cfg: { blunder: 0 } });
  const dt = Date.now() - t0;
  check(QI.movesFrom(view, mv.from).some(m => m.to === mv.to), 'ход на полной доске легален');
  check(dt < 3000, `сложный уровень укладывается в бюджет (${dt} мс)`);
  const t1 = Date.now();
  ai.chooseMove({ view, side: 'red', level: 'easy', rng });
  check(Date.now() - t1 < 1200, 'новичок отвечает быстро');
}

/* 10. Четыре уровня различаются бюджетом и глубиной */
{
  const levels = Object.keys(ai.LEVELS);
  check(levels.length === 4, 'четыре уровня: ' + levels.join(', '));
  const cfg = l => ai.LEVELS[l];
  check(cfg('easy').budgetMs < cfg('medium').budgetMs
    && cfg('medium').budgetMs < cfg('hard').budgetMs
    && cfg('hard').budgetMs < cfg('expert').budgetMs, 'бюджеты растут от новичка к эксперту');
  check(cfg('easy').maxDepth <= cfg('medium').maxDepth
    && cfg('medium').maxDepth < cfg('hard').maxDepth
    && cfg('hard').maxDepth < cfg('expert').maxDepth, 'глубина растёт от новичка к эксперту');
  check(cfg('easy').blunder > cfg('medium').blunder
    && cfg('medium').blunder > cfg('hard').blunder
    && cfg('hard').blunder > cfg('expert').blunder, 'частота намеренных ошибок падает от новичка к эксперту');
}

/* 11. История движения: ходившая фигура не может быть миной или флагом */
{
  const st = state(mineBoard);
  const view = viewOf(st, 'red', false);
  const movedId = view.pieces[QI.idx(5, 5)].id;
  const belief = ai.__debug.boardFromView(view, 'red', [], null,
    { movedIds: new Set([movedId]), turnedIds: new Set() }, rng);
  let mineAtMoved = 0;
  let flagAtMoved = 0;
  const code = b => {
    const c = b[QI.idx(5, 5)];
    return QI.ORDER[c > 12 ? c - 13 : c - 1];
  };
  for (let k = 0; k < 60; k++) {
    const t = code(belief.sample());
    if (t === 'dilei') mineAtMoved++;
    if (t === 'junqi') flagAtMoved++;
  }
  check(mineAtMoved === 0, 'ходившая фигура не назначается миной');
  check(flagAtMoved === 0, 'ходившая фигура не назначается флагом');
}

/* 12. История поворота на рельсах: только сапёр */
{
  const st = state(mineBoard);
  const view = viewOf(st, 'red', false);
  const turnedId = view.pieces[QI.idx(5, 5)].id;
  const belief = ai.__debug.boardFromView(view, 'red', [], null,
    { movedIds: new Set([turnedId]), turnedIds: new Set([turnedId]) }, rng);
  let allEngineers = true;
  for (let k = 0; k < 40; k++) {
    const c = belief.sample()[QI.idx(5, 5)];
    const t = QI.ORDER[c > 12 ? c - 13 : c - 1];
    if (t !== 'gongbing') allEngineers = false;
  }
  check(allEngineers, 'повернувшая на рельсах фигура — сапёр');
}

/* 13. Эксперт: легальный ход и укладывается в бюджет */
{
  let st = QI.createGame(rng);
  for (let i = 0; i < 10; i++) {
    const ms = QI.allMoves(st, st.turn);
    st = QI.applyMove(st, ms[Math.floor(rng() * ms.length)]).state;
  }
  const view = QI.publicView(st, 'red', new Set());
  const t0 = Date.now();
  const mv = ai.chooseMove({ view, side: 'red', level: 'expert', rng });
  const dt = Date.now() - t0;
  check(!!mv && QI.movesFrom(view, mv.from).some(m => m.to === mv.to), 'эксперт делает легальный ход');
  check(dt < 4000, `эксперт укладывается в бюджет (${dt} мс)`);
}

/* 14. Эндшпиль без скрытых фигур: быстрый точный поиск */
{
  const open = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [7, 1, 'shizhang', 'red'],
    [1, 2, 'junqi', 'blue'], [1, 1, 'dilei', 'blue'], [7, 2, 'yingzhang', 'blue'],
  ]);
  const view = viewOf(open, 'red', true);
  const t0 = Date.now();
  const mv = ai.chooseMove({ view, side: 'red', level: 'expert', rng });
  check(QI.movesFrom(view, mv.from).some(m => m.to === mv.to), 'эндшпиль: ход легален');
  check(Date.now() - t0 < 3000, 'эндшпиль считается быстро');
}

/* 15. Детерминизм: одинаковый сид — одинаковый ход (два независимых прогона) */
{
  const seed = s => {
    let a = s >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), 1 | t);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const st = state(mineBoard);
  const view = viewOf(st, 'red', false);
  // фиксированная глубина и один расклад: результат не зависит от скорости машины
  const cfg = { maxDepth: 2, samples: 1, q: 0, budgetMs: 5000, blunder: 0 };
  const m1 = ai.chooseMove({ view, side: 'red', level: 'medium', rng: seed(4242), cfg });
  const m2 = ai.chooseMove({ view, side: 'red', level: 'medium', rng: seed(4242), cfg });
  check(m1.from === m2.from && m1.to === m2.to, 'одинаковый сид даёт одинаковый ход');
}

/* 16. Раскрытый флаг: ИИ знает, что главком погиб, и видит ставку */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [11, 2, 'paizhang', 'red'],
    [1, 2, 'junqi', 'blue'], [2, 1, 'siling', 'blue'], [3, 3, 'paizhang', 'blue'],
  ], 'red');
  st.flagShown = { red: false, blue: true };
  st.flagReveal = true;
  const view = QI.publicView(st, 'red', new Set());
  check(view.pieces[QI.idx(1, 2)].type === 'junqi', 'раскрытый флаг виден в срезе');
  check(view.flags.blue === true, 'срез сообщает о раскрытом флаге');

  const belief = ai.__debug.boardFromView(view, 'red', [], null, null, rng);
  const silingCode = 13 + QI.ORDER.indexOf('siling');
  let siling = 0, flagOk = 0;
  for (let k = 0; k < 40; k++) {
    const b = belief.sample();
    for (let i = 0; i < QI.N; i++) if (b[i] === silingCode) siling++;
    if (b[QI.idx(1, 2)] === 13 + QI.ORDER.indexOf('junqi')) flagOk++;
  }
  check(siling === 0, 'раскрытый флаг исключает погибшего главкома из раскладов');
  check(flagOk === 40, 'флаг закреплён в своей ставке во всех раскладах');
}

/* 17. ИИ атакует известный флаг */
{
  const st = state([
    [12, 2, 'junqi', 'red'], [12, 1, 'dilei', 'red'], [2, 2, 'gongbing', 'red'],
    [1, 2, 'junqi', 'blue'], [3, 3, 'paizhang', 'blue'],
  ], 'red');
  st.flagShown = { red: false, blue: true };
  st.flagReveal = true;
  const view = QI.publicView(st, 'red', new Set());
  const t0 = Date.now();
  const mv = ai.chooseMove({ view, side: 'red', level: 'hard', rng, cfg: { blunder: 0 } });
  check(mv.from === QI.idx(2, 2) && mv.to === QI.idx(1, 2),
    'ИИ забирает раскрытый флаг сапёром (' + QI.cellName(mv.from) + '→' + QI.cellName(mv.to) + ')');
  check(Date.now() - t0 < 3000, 'решение по известному флагу быстрое');
}

console.log(failed === 0 ? '\nИТОГ: все тактические проверки пройдены' : `\nИТОГ: провалов ${failed}`);
process.exit(failed === 0 ? 0 : 1);
