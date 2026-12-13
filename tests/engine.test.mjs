// Автотесты движка 军棋 (engine.js) и проверка, что автономный junqi.html не разъехался.
// Запуск:  node tests/engine.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { QI } from '../engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'junqi.html'), 'utf8');

const uiMatch = html.match(/\/\/ ===== UI START =====([\s\S]*?)\/\/ ===== UI END =====/);
assert.ok(uiMatch, 'в junqi.html не найден UI-блок');
// синтаксис UI-скрипта проверяем без выполнения (DOM тут нет)
assert.doesNotThrow(() => new Function(uiMatch[1]), 'синтаксис UI-скрипта');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

let seed = 1;
const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const lcg = s => { let x = s >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; };

/* ---------- доска ---------- */
eq(QI.N, 60, 'всего пунктов');
eq(QI.CAMPS.size, 10, 'лагерей');
eq(QI.HQS.size, 4, 'ставок');
eq(QI.sideSquares('red').length, 25, 'пунктов у красных');
eq(QI.sideSquares('blue').length, 25, 'пунктов у синих');
ok(QI.sideSquares('red').every(i => !QI.isCamp(i)), 'в лагерях фигур не ставят');
ok(QI.sideSquares('red').every(i => QI.rowOf(i) >= 7), 'красные внизу');
ok(QI.RAIL_NODES.size > 20, 'железнодорожная сеть не пустая');

/* ---------- жеребьёвка расстановки ---------- */
for (let k = 0; k < 150; k++) {
  for (const side of ['red', 'blue']) {
    const pieces = QI.generateSetup(side, lcg(k * 31 + 7));
    const list = Object.entries(pieces).map(([i, p]) => [Number(i), p]);
    eq(list.length, 25, `фигур у ${side}`);

    const counts = {};
    for (const [, p] of list) counts[p.type] = (counts[p.type] || 0) + 1;
    for (const t of QI.ORDER) eq(counts[t], QI.TYPE[t].n, `количество ${t}`);

    for (const [i, p] of list) {
      ok(p.side === side, 'сторона фигуры');
      ok(!QI.isCamp(i), 'лагерь пуст при расстановке');
      ok(QI.rowOf(i) <= 6 === (side === 'blue'), 'фигура на своей половине');
      if (p.type === 'junqi') ok(QI.isHQ(i), 'знамя в ставке');
      if (p.type === 'dilei') {
        ok(QI.BACK_ROWS[side].includes(QI.rowOf(i)), 'мина в двух задних рядах');
        ok(!QI.isHQ(i), 'мина не в ставке');
      }
      if (p.type === 'zhadan') ok(QI.rowOf(i) !== QI.FRONT_ROW[side], 'бомба не в переднем ряду');
    }
  }
}

const g0 = QI.createGame(lcg(99));
eq(Object.keys(g0.pieces).length, 50, 'всего 50 фигур в партии');
eq(g0.turn, 'red', 'первыми ходят красные');

/* ---------- вспомогательные состояния ---------- */
function st(arr, turn) {
  const pieces = {};
  for (const [r, c, type, side] of arr) {
    pieces[QI.idx(r, c)] = { side: side || (r <= 6 ? 'blue' : 'red'), type };
  }
  return { pieces, turn: turn || 'red' };
}
const targets = (s, r, c) => new Set(QI.movesFrom(s, QI.idx(r, c)).map(m => m.to));
const has = (s, r, c, tr, tc) => targets(s, r, c).has(QI.idx(tr, tc));

/* ---------- одиночные ходы ---------- */
{
  const s = st([[12, 1, 'paizhang']]);
  const t = [...targets(s, 12, 1)].map(i => [QI.rowOf(i), QI.colOf(i)]).sort();
  eq(t, [[11, 1], [12, 2]], 'угол: два хода по дороге');
}

{
  const s = st([[11, 1, 'paizhang']]);
  ok(has(s, 11, 1, 11, 5), 'поезд по горизонтали');
  ok(has(s, 11, 1, 2, 1), 'поезд по вертикали');
  ok(!has(s, 11, 1, 1, 1), 'рельс не тянется в задний ряд');
  ok(has(st([[2, 1, 'paizhang']]), 2, 1, 1, 1), 'шаг с рельса на шоссе');
  ok(!has(s, 11, 1, 2, 5), 'без поворотов нельзя');
  ok(!has(s, 11, 1, 6, 5), 'без поворотов нельзя (2)');
}

{
  const s = st([[2, 1, 'gongbing']]);
  ok(has(s, 2, 1, 6, 5), 'сапёр поворачивает на рельсах');
  ok(has(s, 2, 1, 7, 5), 'сапёр проезжает через перевал в колонне E');
  ok(has(s, 2, 1, 7, 3), 'сапёр проходит центральный отрезок');
  const s2 = st([[2, 1, 'lvzhang']]);
  ok(!has(s2, 2, 1, 6, 5), 'не сапёр не поворачивает');
}

{
  const s = st([[6, 2, 'paizhang', 'red']]);
  ok(!has(s, 6, 2, 7, 2), 'перевал закрыт в колонне B');
  ok(has(s, 6, 2, 6, 1), 'дорога вдоль переднего ряда');
  const s2 = st([[6, 1, 'paizhang', 'red']]);
  ok(has(s2, 6, 1, 7, 1), 'перевал открыт в колонне A');
}

{
  const blocked = st([[11, 3, 'paizhang'], [11, 4, 'shizhang', 'blue']]);
  ok(!has(blocked, 11, 3, 11, 5), 'фигура не перепрыгивает');
  ok(has(blocked, 11, 3, 11, 4), 'можно атаковать первую фигуру на пути');
  const friend = st([[11, 3, 'paizhang'], [11, 4, 'shizhang', 'red']]);
  ok(!has(friend, 11, 3, 11, 4), 'своих бить нельзя');
}

{
  const s = st([[4, 3, 'paizhang', 'red'], [3, 3, 'siling', 'blue']], 'blue');
  ok(!has(s, 3, 3, 4, 3), 'лагерь защищает от атаки');
  const out = st([[4, 3, 'paizhang', 'red']]);
  ok(has(out, 4, 3, 3, 2), 'из лагеря можно выйти по диагонали');
  ok(has(out, 4, 3, 5, 4), 'из лагеря можно выйти по диагонали (2)');
  ok(!has(st([[3, 1, 'paizhang', 'red']]), 3, 1, 4, 2), 'диагонали без лагеря нет');
}

{
  ok(QI.movesFrom(st([[12, 2, 'shizhang', 'red']]), QI.idx(12, 2)).length === 0, 'из ставки не ходят');
  ok(QI.movesFrom(st([[11, 2, 'dilei', 'red']]), QI.idx(11, 2)).length === 0, 'мина не ходит');
  ok(QI.movesFrom(st([[12, 4, 'junqi', 'red']]), QI.idx(12, 4)).length === 0, 'знамя не ходит');
}

{
  const s = st([[11, 1, 'lvzhang']]);
  for (const mv of QI.movesFrom(s, QI.idx(11, 1))) {
    const dr = Math.abs(QI.rowOf(mv.to) - 11), dc = Math.abs(QI.colOf(mv.to) - 1);
    const far = dr + dc > 1 && !(dr === 1 && dc === 1);
    if (far) ok(dr === 0 || dc === 0, 'дальний ход только по прямой');
  }
}

/* ---------- бой ---------- */
const f = (a, d) => QI.fight({ type: a }, { type: d });
eq(f('gongbing', 'dilei'), 'attacker', 'сапёр снимает мину');
eq(f('paizhang', 'dilei'), 'defender', 'мина съедает пехоту');
eq(f('zhadan', 'dilei'), 'both', 'бомба и мина гибнут обе');
eq(f('siling', 'zhadan'), 'both', 'бомба забирает главкома');
eq(f('siling', 'gongbing'), 'attacker', 'старший побеждает');
eq(f('gongbing', 'siling'), 'defender', 'младший гибнет');
eq(f('shizhang', 'shizhang'), 'both', 'равные гибнут оба');
eq(f('siling', 'junqi'), 'attacker', 'знамя берут');

/* ---------- применение хода ---------- */
{
  const s = st([[12, 2, 'junqi', 'blue'], [11, 2, 'siling', 'red']], 'red');
  const ev = QI.applyMove(s, { from: QI.idx(11, 2), to: QI.idx(12, 2) });
  eq(ev.winner, 'red', 'победа по знамени');
  eq(ev.reason, 'flag', 'причина победы');
}

{
  const s = st([[12, 2, 'junqi', 'blue'], [11, 1, 'paizhang', 'red']], 'red');
  const ev = QI.applyMove(s, { from: QI.idx(11, 1), to: QI.idx(10, 1) });
  eq(ev.winner, 'red', 'соперник без ходов проигрывает');
  eq(ev.reason, 'stuck', 'причина — нет ходов');
}

{
  const s = st([[11, 1, 'paizhang', 'red'], [11, 3, 'dilei', 'blue']], 'red');
  const ev = QI.applyMove(s, { from: QI.idx(11, 1), to: QI.idx(11, 3) });
  eq(ev.result, 'defender', 'атакующий гибнет о мину');
  eq(ev.state.pieces[QI.idx(11, 1)], undefined, 'атакующий снят');
  eq(ev.state.pieces[QI.idx(11, 3)].type, 'dilei', 'мина осталась');
  eq(ev.state.pieces[QI.idx(11, 3)].side, 'blue', 'мина на месте');
}

{
  const s = st([[11, 1, 'paizhang', 'red'], [11, 3, 'shizhang', 'blue']], 'red');
  const ev = QI.applyMove(s, { from: QI.idx(11, 1), to: QI.idx(11, 3) });
  eq(ev.result, 'defender', 'младший гибнет');
  eq(ev.state.turn, 'blue', 'ход переходит сопернику');
}

/* ---------- инварианты на случайных партиях ---------- */
for (let k = 0; k < 25; k++) {
  const g = QI.createGame(lcg(k * 131 + 5));
  for (const side of ['red', 'blue']) {
    for (const mv of QI.allMoves(g, side)) {
      const target = g.pieces[mv.to];
      const src = g.pieces[mv.from];
      ok(!target || target.side !== side, 'нет атаки своих');
      ok(!target || !QI.isCamp(mv.to), 'нет атаки в лагере');
      ok(src && src.side === side, 'ходит только своя фигура');
      ok(QI.rowOf(mv.to) >= 1 && QI.rowOf(mv.to) <= 12, 'в границах доски');
      ok(mv.capture === !!target, 'признак боя верен');
    }
  }
}

/* ---------- ИИ ---------- */
{
  const s = st([[12, 2, 'junqi', 'blue'], [11, 2, 'siling', 'red']], 'red');
  const mv = QI.chooseAiMove(s, 'red', lcg(5));
  ok(mv && mv.to === QI.idx(12, 2), 'ИИ берёт знамя, когда может');
}

{
  let aiOk = 0;
  for (let k = 0; k < 20; k++) {
    const g = QI.createGame(lcg(k * 17 + 3));
    const r = lcg(k + 11);
    for (let ply = 0; ply < 6; ply++) {
      const side = g.turn;
      const mv = QI.chooseAiMove(g, side, r);
      if (!mv) break;
      const legal = QI.allMoves(g, side).some(m => m.from === mv.from && m.to === mv.to);
      if (!legal) break;
      aiOk++;
      const ev = QI.applyMove(g, mv);
      if (ev.winner) break;
    }
  }
  ok(aiOk === 120, 'ИИ всегда выбирает легальный ход: ' + aiOk + '/120');
}

/* ---------- случайная партия не ломает инварианты ---------- */
{
  const g = QI.createGame(lcg(4242));
  let prevCount = Object.keys(g.pieces).length;
  for (let ply = 0; ply < 60; ply++) {
    const moves = QI.allMoves(g, g.turn);
    if (!moves.length) { checks++; break; }
    const mv = moves[Math.floor(rng() * moves.length)];
    const ev = QI.applyMove(g, mv);
    Object.assign(g, ev.state);
    const count = Object.keys(g.pieces).length;
    ok(count <= prevCount, 'фигур не становится больше');
    ok(ev.winner || g.turn !== ev.side, 'ход передан сопернику');
    prevCount = count;
    if (ev.winner) break;
  }
  checks++;
}

/* ---------- id фигур ---------- */
{
  const g = QI.createGame(lcg(777));
  const ids = new Set();
  for (const k in g.pieces) {
    const p = g.pieces[k];
    ok(Number.isInteger(p.id), 'у фигуры есть id');
    ok(!ids.has(p.id), 'id уникальны');
    ids.add(p.id);
  }
  eq(ids.size, 50, 'всего 50 уникальных id');

  // id не меняются при ходе
  const moves = QI.allMoves(g, 'red');
  const before = {};
  for (const k in g.pieces) before[g.pieces[k].id] = g.pieces[k].type;
  const ev = QI.applyMove(g, moves[0]);
  for (const k in ev.state.pieces) {
    const p = ev.state.pieces[k];
    eq(before[p.id], p.type, 'id переехал вместе с фигурой');
  }
}

/* ---------- срез для игрока: свои видны, чужие закрыты ---------- */
{
  const g = QI.createGame(lcg(2024));
  const redView = QI.publicView(g, 'red', new Set());
  const blueView = QI.publicView(g, 'blue', new Set());

  eq(Object.keys(redView.pieces).length, 25 + 25, 'в срезе все 50 позиций');
  eq(redView.you, 'red', 'сторона среза');
  eq(blueView.you, 'blue', 'сторона среза (2)');

  let redKnown = 0, blueKnown = 0, hidden = 0;
  for (const k in redView.pieces) {
    const p = redView.pieces[k];
    if (p.side === 'red') {
      ok(!!p.type, 'своя фигура не скрыта');
      redKnown++;
    } else {
      ok(p.type === null && p.hidden === true, 'чужая фигура закрыта');
      ok(Number.isInteger(p.id), 'у закрытой фигуры есть id');
      hidden++;
    }
  }
  eq(redKnown, 25, 'видно 25 своих');
  eq(hidden, 25, 'скрыто 25 чужих');

  for (const k in blueView.pieces) if (blueView.pieces[k].side === 'blue') blueKnown++;
  eq(blueKnown, 25, 'синий видит 25 своих');

  // та же позиция, но с одним вскрытым id
  const enemyId = Object.entries(g.pieces).find(([, p]) => p.side === 'blue')[0];
  const targetId = g.pieces[enemyId].id;
  const rev = QI.publicView(g, 'red', new Set([targetId]));
  ok(!!rev.pieces[enemyId].type, 'вскрытая фигура получает тип');
  ok(!rev.pieces[enemyId].hidden, 'вскрытая фигура не помечена закрытой');
}

/* ---------- подсказки ходов работают по чужому срезу ---------- */
{
  const g = QI.createGame(lcg(555));
  const view = QI.publicView(g, 'red', new Set());
  for (const k in view.pieces) {
    const p = view.pieces[k];
    if (p.side !== 'red') continue;
    const fromFiltered = QI.movesFrom(view, Number(k));
    const fromReal = QI.movesFrom(g, Number(k));
    eq(fromFiltered.length, fromReal.length, 'срез даёт те же ходы для своих фигур');
    for (let i = 0; i < fromFiltered.length; i++) eq(fromFiltered[i].to, fromReal[i].to, 'тот же пункт');
  }
}

/* ---------- гибель главкома раскрывает флаг ---------- */
{
  const mk = (extra = {}) => {
    const g = st([
      [12, 2, 'junqi', 'red'], [11, 2, 'siling', 'red'], [10, 2, 'paizhang', 'red'],
      [1, 2, 'junqi', 'blue'], [2, 2, 'siling', 'blue'], [3, 2, 'zhadan', 'blue'],
    ], 'red');
    return Object.assign(g, { flagShown: { red: false, blue: false }, flagReveal: true }, extra);
  };

  // главком гибнет от бомбы: флаг красных раскрыт, флаг синих — нет
  {
    const g = mk();
    const before = QI.publicView(g, 'blue', new Set());
    eq(before.pieces[QI.idx(12, 2)].type, null, 'до боя флаг скрыт');
    const ev = QI.applyMove(g, { from: QI.idx(11, 2), to: QI.idx(3, 2) });
    eq(ev.result, 'both', 'главком и бомба гибнут оба');
    eq(ev.flagRevealed, ['red'], 'раскрыт только флаг погибшего главкома');
    eq(ev.state.flagShown, { red: true, blue: false }, 'состояние запомнило раскрытие');
    const after = QI.publicView(ev.state, 'blue', new Set());
    eq(after.pieces[QI.idx(12, 2)].type, 'junqi', 'противник видит флаг');
    eq(after.flags.red, true, 'срез сообщает о раскрытом флаге');
    const stillHidden = Object.entries(after.pieces).find(([k, p]) => p.side === 'red' && Number(k) !== QI.idx(12, 2));
    eq(stillHidden[1].type, null, 'остальные красные фигуры по-прежнему скрыты');
  }

  // главком гибнет от мины
  {
    const g = mk();
    g.pieces[QI.idx(3, 2)] = { side: 'blue', type: 'dilei' };
    const ev = QI.applyMove(g, { from: QI.idx(11, 2), to: QI.idx(3, 2) });
    eq(ev.result, 'defender', 'главком гибнет на мине');
    eq(ev.flagRevealed, ['red'], 'мина тоже раскрывает флаг');
  }

  // взаимная гибель главкомов
  {
    const g = mk();
    g.pieces[QI.idx(3, 2)] = { side: 'blue', type: 'siling' };
    const ev = QI.applyMove(g, { from: QI.idx(11, 2), to: QI.idx(3, 2) });
    eq(ev.result, 'both', 'равные главкомы гибнут оба');
    eq(ev.flagRevealed.sort(), ['blue', 'red'], 'раскрыты оба флага');
  }

  // обычная гибель флаг не раскрывает
  {
    const g = mk();
    const ev = QI.applyMove(g, { from: QI.idx(10, 2), to: QI.idx(3, 2) });
    eq(ev.result, 'both', 'пехота и бомба гибнут');
    eq(ev.flagRevealed, [], 'без главкома флаг не раскрывается');
    eq(ev.state.flagShown, { red: false, blue: false }, 'флаги остаются скрытыми');
  }

  // старое сохранение: правило выключено, флаг не раскрывается
  {
    const g = mk({ flagReveal: false });
    const ev = QI.applyMove(g, { from: QI.idx(11, 2), to: QI.idx(3, 2) });
    eq(ev.result, 'both', 'главком гибнет');
    eq(ev.flagRevealed, [], 'в старой партии правило не действует');
    eq(QI.publicView(ev.state, 'blue', new Set()).pieces[QI.idx(12, 2)].type, null, 'флаг остаётся скрытым');
  }

  // захват флага не считается его раскрытием
  {
    const g = mk();
    const ev = QI.applyMove(g, { from: QI.idx(11, 2), to: QI.idx(1, 2) });
    eq(ev.reason, 'flag', 'флаг захвачен');
    eq(ev.flagRevealed, [], 'победа не требует раскрытия');
  }
}

console.log(`OK: ${checks} проверок пройдено`);
