// Диагностика эффективности уровней ИИ: глубина, число раскладов, время.
// Запуск: node tests/bench/levels.mjs [--positions 12] [--plies 12] [--seed 1]

import { QI } from '../../engine.js';
import { AI } from '../../ai.js';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const POSITIONS = Number(arg('positions', 12));
const PLIES = Number(arg('plies', 12));
const SEED = Number(arg('seed', 1));
const LEVELS = ['easy', 'medium', 'hard', 'expert'];

function rng(a) {
  a |= 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ai = AI(QI);
const rows = [];

for (let i = 1; i <= POSITIONS; i++) {
  const r = rng(SEED * 1009 + i * 17 + 3);
  let state = QI.createGame(r);
  for (let ply = 0; ply < PLIES; ply++) {
    const moves = QI.allMoves(state, state.turn);
    if (!moves.length) break;
    state = QI.applyMove(state, moves[Math.floor(r() * moves.length)]).state;
  }
  const side = state.turn;
  const view = QI.publicView(state, side, new Set());
  const row = { seed: SEED, index: i, side, pieces: Object.keys(state.pieces).length };
  for (const level of LEVELS) {
    const t0 = Date.now();
    const move = ai.chooseMove({ view, side, level, rng: rng(SEED * 31 + i + level.length) });
    const run = ai.__debug.lastRun() || {};
    row[level] = {
      move: move ? `${move.from}>${move.to}` : '-',
      ms: Date.now() - t0,
      rounds: run.rounds,
      samples: run.samples,
      elapsed: run.elapsed,
      maxDepth: run.maxDepth,
      q: run.q,
      budgetMs: run.budgetMs,
    };
  }
  rows.push(row);
}

const avg = (pick) => (rows.reduce((sum, row) => sum + pick(row), 0) / rows.length);

console.log(`Позиции: ${POSITIONS}, случайные ходы до позиции: ${PLIES}, сид: ${SEED}`);
console.log('level   budget  ms     depth (rounds)          samples  same-as-medium');
for (const level of LEVELS) {
  const depths = rows.reduce((acc, row) => {
    const d = row[level].rounds;
    acc[d] = (acc[d] || 0) + 1;
    return acc;
  }, {});
  const depthText = Object.keys(depths).sort().map(d => `${d}:${depths[d]}`).join(' ');
  const same = rows.filter(row => row[level].move === row.medium.move).length;
  const budget = rows[0][level].budgetMs;
  console.log(
    `${level.padEnd(7)} ${String(budget).padStart(4)}мс  ${String(Math.round(avg(row => row[level].ms))).padStart(4)}  `
    + `${depthText.padEnd(24)} ${avg(row => row[level].samples).toFixed(1).padStart(7)}  `
    + `${same}/${rows.length}`,
  );
}
