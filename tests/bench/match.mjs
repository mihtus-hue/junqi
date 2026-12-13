// Матчи ИИ: одинаковые стартовые позиции, фиксированные сиды, смена сторон,
// одинаковый бюджет времени на ход, учёт времени и нелегальных ходов.
//
// node tests/bench/match.mjs --games 60 --budget 120 --new-level hard --old-level hard
//
// Эталон 3.6.0 лежит в tests/bench/baseline-ai.js и не меняется.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { QI } from '../../engine.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const flag = name => args.includes('--' + name);

const GAMES = Number(arg('games', 60));
const BUDGET = Number(arg('budget', 120));
const OLD_BUDGET = Number(arg('old-budget', BUDGET));
const NEW_BUDGET = Number(arg('new-budget', BUDGET));
const OLD_LEVEL = arg('old-level', 'hard');
const NEW_LEVEL = arg('new-level', 'hard');
const OLD_PATH = path.resolve(ROOT, arg('old', 'tests/bench/baseline-ai.js'));
const NEW_PATH = path.resolve(ROOT, arg('new', 'ai.js'));
const SEED = Number(arg('seed', 1));
const MAX_MOVES = Number(arg('max-moves', 500));
const JSON_OUT = arg('json', '');
const LABEL = arg('label', '');
const NEW_CFG_ARG = arg('new-cfg', '');
const NEW_CFG = (() => {
  if (!NEW_CFG_ARG) return null;
  try {
    const file = path.resolve(ROOT, NEW_CFG_ARG);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    return JSON.parse(NEW_CFG_ARG);
  } catch {
    return null;
  }
})();

const QUIET = flag('quiet');

const mulberry32 = seed => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const RANK = t => QI.TYPE[t].v;

const oldMod = await import(pathToFileURL(OLD_PATH).href);
const newMod = await import(pathToFileURL(NEW_PATH).href);
const OLD = oldMod.AI(QI);
const NEW = newMod.AI(QI);

const realRandom = Math.random;

function turnsInPath(state, from, to) {
  const p = QI.routePath(state, from, to);
  if (!p || p.length < 3) return false;
  const dirs = new Set();
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i];
    dirs.add((QI.rowOf(b) - QI.rowOf(a)) + ':' + (QI.colOf(b) - QI.colOf(a)));
  }
  return dirs.size > 1;
}

function playGame(gameIndex, oldIsRed) {
  const setupRng = mulberry32((SEED * 2654435761 + gameIndex * 40503) >>> 0);
  let state = QI.createGame(setupRng);

  const revealed = new Set();
  const fallen = { red: [], blue: [] };
  const notesById = { red: new Map(), blue: new Map() };
  const movedIds = new Set();
  const turnedIds = new Set();

  const sideOf = (engine) => (oldIsRed ? { red: engine.old, blue: engine.new } : { red: engine.new, blue: engine.old });
  const engines = sideOf({ old: OLD, new: NEW });
  const role = { red: oldIsRed ? 'old' : 'new', blue: oldIsRed ? 'new' : 'old' };

  const time = { old: [], new: [] };
  let illegal = 0;
  let errors = 0;
  let moves = 0;
  let winner = null;

  while (moves < MAX_MOVES && !winner) {
    const side = state.turn;
    const engine = engines[side];
    const who = role[side];
    const enemy = QI.other(side);

    const view = QI.publicView(state, side, revealed);
    const deadKnown = fallen[enemy].map(p => p.type);
    const notesByPos = new Map();
    for (const k in view.pieces) {
      const p = view.pieces[k];
      if (p.side === side || p.type) continue;
      const nt = notesById[side].get(p.id);
      if (nt) notesByPos.set(Number(k), nt);
    }

    const rng = mulberry32((SEED * 7919 + gameIndex * 104729 + moves * 1301) >>> 0);
    const opts = {
      view,
      side,
      level: who === 'old' ? OLD_LEVEL : NEW_LEVEL,
      budgetMs: who === 'old' ? OLD_BUDGET : NEW_BUDGET,
      deadKnown,
      notes: notesByPos.size ? notesByPos : null,
      history: { movedIds, turnedIds },
      moveNumber: moves,
      rng,
    };
    if (who === 'new' && NEW_CFG) opts.cfg = NEW_CFG;

    const t0 = performance.now();
    let mv = null;
    try {
      mv = engine.chooseMove(opts);
    } catch (err) {
      errors++;
      mv = null;
    }
    const dt = performance.now() - t0;
    time[who].push(dt);

    const legal = QI.allMoves(state, side);
    const ok = mv && legal.some(m => m.from === mv.from && m.to === mv.to);
    if (!ok) {
      illegal++;
      mv = legal.length ? legal[Math.floor(rng() * legal.length)] : null;
    }
    if (!mv) { winner = enemy; break; }

    const turned = turnsInPath(state, mv.from, mv.to);
    const ev = QI.applyMove(state, mv);
    if (ev.attackerId !== undefined) movedIds.add(ev.attackerId);
    if (turned && ev.attackerId !== undefined) turnedIds.add(ev.attackerId);

    if (ev.defender) {
      if (ev.result !== 'defender') fallen[ev.defenderSide].push({ type: ev.defender, id: ev.defenderId });
      if (ev.result !== 'attacker') fallen[side].push({ type: ev.piece, id: ev.attackerId });
      if (ev.result === 'defender' && ev.defender === 'dilei') revealed.add(ev.defenderId);
    }
    // вывод из боя: выживший защитник заведомо старше атакующего (знает только атакующий)
    if (ev.defender && ev.result === 'defender' && ev.defender !== 'dilei' && RANK(ev.piece) > 0) {
      const prev = notesById[side].get(ev.defenderId) || {};
      notesById[side].set(ev.defenderId, { ...prev, minV: RANK(ev.piece) + 1 });
    }
    if (ev.defender && ev.result === 'attacker' && ev.defender === 'dilei') revealed.add(ev.defenderId);

    state = ev.state;
    moves++;
    if (ev.winner) winner = ev.winner;
  }

  const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  return {
    winner,
    moves,
    oldIsRed,
    time: { old: avg(time.old), new: avg(time.new) },
    maxTime: { old: Math.max(0, ...time.old), new: Math.max(0, ...time.new) },
    illegal,
    errors,
  };
}

Math.random = mulberry32((SEED * 99991) >>> 0);
const results = [];
const started = performance.now();
for (let g = 0; g < GAMES; g++) {
  const oldIsRed = g % 2 === 0;
  const r = playGame(g, oldIsRed);
  results.push(r);
  if (!QUIET && (g + 1) % 10 === 0) {
    const nw = results.filter(x => (x.winner === 'red') === x.oldIsRed === false).length;
    process.stdout.write(`  ... ${g + 1}/${GAMES}\n`);
  }
}
Math.random = realRandom;

const oldWins = results.filter(r => r.winner && ((r.winner === 'red') === r.oldIsRed)).length;
const newWins = results.filter(r => r.winner && ((r.winner === 'red') !== r.oldIsRed)).length;
const draws = results.length - oldWins - newWins;
const score = (newWins + draws * 0.5) / results.length;
const avg = key => results.reduce((s, r) => s + r.time[key], 0) / results.length;
const max = key => Math.max(...results.map(r => r.maxTime[key]));
const illegal = results.reduce((s, r) => s + r.illegal, 0);
const errors = results.reduce((s, r) => s + r.errors, 0);
const avgMoves = results.reduce((s, r) => s + r.moves, 0) / results.length;

const summary = {
  label: LABEL,
  games: GAMES,
  budgetMs: BUDGET,
  oldBudgetMs: OLD_BUDGET,
  newBudgetMs: NEW_BUDGET,
  old: { path: path.relative(ROOT, OLD_PATH), level: OLD_LEVEL, wins: oldWins, avgMs: +avg('old').toFixed(1) },
  new: { path: path.relative(ROOT, NEW_PATH), level: NEW_LEVEL, wins: newWins, avgMs: +avg('new').toFixed(1) },
  draws,
  scoreNew: +score.toFixed(3),
  winrateNew: +(newWins / Math.max(1, oldWins + newWins)).toFixed(3),
  avgMoves: Math.round(avgMoves),
  maxMs: { old: +max('old').toFixed(0), new: +max('new').toFixed(0) },
  illegalMoves: illegal,
  engineErrors: errors,
  elapsedSec: +((performance.now() - started) / 1000).toFixed(1),
  seed: SEED,
};

console.log(JSON.stringify(summary, null, 2));
if (JSON_OUT) {
  const file = path.resolve(ROOT, JSON_OUT);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ summary, results }, null, 2));
  console.log('сохранено: ' + JSON_OUT);
}
