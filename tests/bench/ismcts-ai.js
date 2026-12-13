// Экспериментальный ISMCTS (root sampling): статистика по корневым ходам
// накапливается по всем раскладам сразу, а не «лучший ход в каждом раскладе».
// Используется только в замерах tests/bench/match.mjs; в игру не включается.

import { AI as PIMC } from '../../ai.js';

export const AI = (QI) => {
  'use strict';
  const base = PIMC(QI);
  const D = base.__debug;
  const WIN = D.WIN;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function rollout(b, side, depth, rng) {
    if (depth <= 0) return D.evalBoard(b, side);
    const moves = D.genMoves(b, side);
    if (!moves.length) return -WIN;
    const caps = moves.filter(m => b[m & 63]);
    const mv = caps.length && rng() < 0.7
      ? caps[Math.floor(rng() * caps.length)]
      : moves[Math.floor(rng() * moves.length)];
    const u = D.apply(b, mv);
    let v;
    if (u.res === 3) v = WIN;
    else v = -rollout(b, QI.other(side), depth - 1, rng);
    D.unapply(b, u);
    return v;
  }

  function chooseMove(opts) {
    const {
      view, side, level = 'hard', budgetMs,
      deadKnown = [], notes = null, history = null, rng = Math.random,
    } = opts;

    const cfg = base.LEVELS[level] || base.LEVELS.hard;
    const budget = Math.max(10, budgetMs || cfg.budgetMs);
    const belief = D.boardFromView(view, side, deadKnown, notes, history, rng);
    const rootMoves = D.genMoves(belief.sample(), side);
    if (!rootMoves.length) return null;
    if (rootMoves.length === 1) return { from: rootMoves[0] >> 6, to: rootMoves[0] & 63 };

    const stats = new Map();
    for (const mv of rootMoves) stats.set(mv, { n: 0, sum: 0 });
    const deadline = now() + budget * 0.9;
    const explore = 40;
    let iterations = 0;

    while (now() < deadline) {
      const b = belief.sample();
      let bestMv = rootMoves[0];
      let bestU = -Infinity;
      for (const mv of rootMoves) {
        const st = stats.get(mv);
        const u = st.n === 0 ? 1e9 : st.sum / st.n + explore * Math.sqrt(Math.log(iterations + 1) / st.n);
        if (u > bestU) { bestU = u; bestMv = mv; }
      }
      const u0 = D.apply(b, bestMv);
      const value = u0.res === 3 ? WIN : -rollout(b, QI.other(side), 5, rng);
      D.unapply(b, u0);
      const st = stats.get(bestMv);
      st.n++;
      st.sum += value;
      iterations++;
    }

    let best = null;
    for (const [mv, st] of stats) {
      if (!st.n) continue;
      const mean = st.sum / st.n;
      if (!best || mean > best.mean) best = { mv, mean };
    }
    const mv = best ? best.mv : rootMoves[0];
    return { from: mv >> 6, to: mv & 63 };
  }

  return { chooseMove, LEVELS: base.LEVELS, __debug: D };
};
