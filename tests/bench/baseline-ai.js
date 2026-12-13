// 军棋 · Цзюньци — ИИ для одиночной игры.
//
// Принципы:
//  1) ИИ НЕ видит истинное состояние. Он получает тот же срез, что и человек:
//     свои фигуры целиком, чужие — закрытыми. Всё, что он знает о противнике,
//     это позиции, вскрытые фигуры, потери (если их вскрывают) и выводы из боёв.
//  2) Неизвестные фигуры он доставляет сам — много раз подряд (PIMC):
//     несколько правдоподобных раскладов, в каждом поиск, затем голосование.
//  3) Оценка позиции — не «съел фигуру», а материал с весами по роли, защита флага,
//     контроль перевалов, лагеря, уязвимость на рельсах.
//
// Уровни: easy (1 полуход), medium (2), hard (3 + больше выборок).

export const AI = (QI) => {
  'use strict';

  const N = QI.N;
  const ORDER = QI.ORDER;
  const TI = {};
  ORDER.forEach((t, i) => { TI[t] = i; });

  // веса по ORDER: 司令…工兵, бомба, мина, флаг
  const VAL = [120, 90, 70, 55, 42, 32, 24, 16, 26, 34, 20, 0];
  const RANK = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0];
  const RED_BASE = 1, BLUE_BASE = 13;

  const codeOf = (side, t) => (side === 'red' ? RED_BASE : BLUE_BASE) + TI[t];
  const tOf = c => (c - 1) % 12;
  const isRedCode = c => c > 0 && c < BLUE_BASE;
  const typeOfCode = c => ORDER[tOf(c)];

  const RAIL_LINK = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) for (const j of QI.RAIL_FLAT[i]) RAIL_LINK[i * N + j] = 1;

  const WIN = 900000;
  const INF = 1e9;

  const LEVELS = {
    easy:   { depth: 1, samples: 1, noise: 70, budget: 120 },
    medium: { depth: 2, samples: 4, noise: 12, budget: 450 },
    hard:   { depth: 4, samples: 8, noise: 0, budget: 1200 },
  };

  /* ---------- генерация ходов на быстрой доске ---------- */
  const mark = new Int32Array(N);
  let markGen = 0;

  function genMoves(b, side) {
    const out = [];
    const redTurn = side === 'red';

    for (let i = 0; i < N; i++) {
      const c = b[i];
      if (!c || isRedCode(c) !== redTurn) continue;
      const type = typeOfCode(c);
      if (type === 'junqi' || type === 'dilei') continue;
      if (QI.HQ_FLAG[i]) continue;
      // дедупликация — в пределах одной фигуры: разные фигуры могут бить один пункт
      markGen += 1;

      const target = (to) => {
        if (mark[to] === markGen) return;
        const q = b[to];
        if (q) {
          if (isRedCode(q) === redTurn) return;
          if (QI.CAMP_FLAG[to]) return;
        }
        mark[to] = markGen;
        out.push((i << 6) | to);
      };

      for (const to of QI.ADJ_FLAT[i]) target(to);

      if (QI.RAIL_NODE_FLAG[i]) {
        if (type === 'gongbing') {
          const seen = new Uint8Array(N);
          seen[i] = 1;
          const stack = [i];
          while (stack.length) {
            const cur = stack.pop();
            for (const nxt of QI.RAIL_FLAT[cur]) {
              if (seen[nxt]) continue;
              seen[nxt] = 1;
              const q = b[nxt];
              if (q) {
                if (isRedCode(q) !== redTurn && !QI.CAMP_FLAG[nxt] && mark[nxt] !== markGen) {
                  mark[nxt] = markGen;
                  out.push((i << 6) | nxt);
                }
                continue;
              }
              if (mark[nxt] !== markGen) {
                mark[nxt] = markGen;
                out.push((i << 6) | nxt);
              }
              stack.push(nxt);
            }
          }
        } else {
          for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            let r = QI.rowOf(i), col = QI.colOf(i), cur = i;
            for (;;) {
              r += dr; col += dc;
              if (r < 1 || r > QI.ROWS || col < 1 || col > QI.COLS) break;
              const nxt = QI.idx(r, col);
              if (!RAIL_LINK[cur * N + nxt]) break;
              const q = b[nxt];
              if (q) {
                if (isRedCode(q) !== redTurn && !QI.CAMP_FLAG[nxt] && mark[nxt] !== markGen) {
                  mark[nxt] = markGen;
                  out.push((i << 6) | nxt);
                }
                break;
              }
              if (mark[nxt] !== markGen) {
                mark[nxt] = markGen;
                out.push((i << 6) | nxt);
              }
              cur = nxt;
            }
          }
        }
      }
    }
    return out;
  }

  /* ---------- бой и применение хода ---------- */
  // 0 — победил атакующий, 1 — защитник, 2 — оба, 3 — взят флаг
  function fightCode(a, d) {
    const at = typeOfCode(a), dt = typeOfCode(d);
    if (dt === 'junqi') return 3;
    if (dt === 'dilei') {
      if (at === 'gongbing') return 0;
      if (at === 'zhadan') return 2;
      return 1;
    }
    if (at === 'zhadan' || dt === 'zhadan') return 2;
    const av = RANK[TI[at]], dv = RANK[TI[dt]];
    return av > dv ? 0 : av < dv ? 1 : 2;
  }

  function apply(b, mv) {
    const from = mv >> 6, to = mv & 63;
    const a = b[from], d = b[to];
    if (!d) {
      b[to] = a;
      b[from] = 0;
      return { from, to, a, d: 0, res: 0 };
    }
    const res = fightCode(a, d);
    if (res === 0 || res === 3) {
      b[to] = a;
      b[from] = 0;
    } else if (res === 1) {
      b[from] = 0;
    } else {
      b[from] = 0;
      b[to] = 0;
    }
    return { from, to, a, d, res };
  }

  function unapply(b, u) {
    b[u.from] = u.a;
    b[u.to] = u.d;
  }

  /* ---------- оценка позиции ---------- */
  function evalBoard(b, side) {
    const red = side === 'red';
    let score = 0;
    let myFlag = -1, opFlag = -1;

    for (let i = 0; i < N; i++) {
      const c = b[i];
      if (!c) continue;
      const t = typeOfCode(c);
      const my = isRedCode(c) === red;
      if (t === 'junqi') { if (my) myFlag = i; else opFlag = i; continue; }

      let v = VAL[TI[t]];
      if (t !== 'dilei') {
        const adv = red ? (12 - QI.rowOf(i)) : (QI.rowOf(i) - 1);
        v += adv * 0.4;
        if (QI.CAMP_FLAG[i]) v += 5;
        if (QI.RAIL_NODE_FLAG[i] && RANK[TI[t]] >= 7) v -= 7;   // тяжёлая фигура на рельсах — мишень
        if (QI.RAIL_NODE_FLAG[i] && t === 'gongbing') v += 3;    // сапёр любит рельсы
      }
      score += my ? v : -v;
    }

    if (opFlag < 0) return WIN;
    if (myFlag < 0) return -WIN;

    // давление на мой флаг и защита своего
    const hq = red ? [QI.idx(12, 2), QI.idx(12, 4)] : [QI.idx(1, 2), QI.idx(1, 4)];
    for (const h of hq) {
      const hr = QI.rowOf(h), hc = QI.colOf(h);
      for (let i = 0; i < N; i++) {
        const c = b[i];
        if (!c) continue;
        if (isRedCode(c) === red) continue;
        const dist = Math.abs(QI.rowOf(i) - hr) + Math.abs(QI.colOf(i) - hc);
        if (dist <= 2) score -= 9;
        else if (dist <= 4) score -= 3;
      }
    }
    // флаг прикрыт своими — спокойнее
    for (const h of hq) {
      if (b[h] === 0 || typeOfCode(b[h]) !== 'junqi') continue;
      for (const j of QI.ADJ_FLAT[h]) {
        const c = b[j];
        if (c && isRedCode(c) === red) score += 6;
      }
    }
    return score;
  }

  /* ---------- поиск ---------- */
  function capValue(b, mv) {
    const d = b[mv & 63];
    return d ? VAL[TI[typeOfCode(d)]] : 0;
  }

  function search(b, side, depth, alpha, beta, ply) {
    if (depth <= 0) return evalBoard(b, side);
    const moves = genMoves(b, side);
    if (!moves.length) return -WIN + ply;

    moves.sort((x, y) => capValue(b, y) - capValue(b, x));

    let best = -INF;
    for (const mv of moves) {
      const u = apply(b, mv);
      const sc = u.res === 3 ? WIN - ply : -search(b, QI.other(side), depth - 1, -beta, -alpha, ply + 1);
      unapply(b, u);
      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function rootSearch(b, side, depth, rng, noise) {
    const moves = genMoves(b, side);
    if (!moves.length) return null;
    moves.sort((x, y) => capValue(b, y) - capValue(b, x));

    let bestMv = moves[0], best = -INF, alpha = -INF;
    for (const mv of moves) {
      const u = apply(b, mv);
      let sc = u.res === 3 ? WIN : -search(b, QI.other(side), depth - 1, -INF, -alpha, 1);
      unapply(b, u);
      if (noise) sc += (rng() - 0.5) * noise;
      if (sc > best) { best = sc; bestMv = mv; alpha = sc; }
    }
    return { move: { from: bestMv >> 6, to: bestMv & 63 }, score: best };
  }

  /* ---------- доска из среза + выборка раскладов ---------- */
  function boardFromView(view, side, deadKnown, notes, rng) {
    const enemy = QI.other(side);
    const base = new Int8Array(N);
    const enemyPositions = [];
    const knownEnemy = {};

    for (let i = 0; i < N; i++) {
      const p = view.pieces[i];
      if (!p) continue;
      if (p.side === side) base[i] = codeOf(side, p.type);
      else if (p.type) {
        base[i] = codeOf(enemy, p.type);
        knownEnemy[p.type] = (knownEnemy[p.type] || 0) + 1;
      } else enemyPositions.push(i);
    }

    // Состав неизвестных: полный набор минус вскрытые на доске и вскрытые погибшие.
    const rem = {};
    for (const t of ORDER) rem[t] = QI.TYPE[t].n - (knownEnemy[t] || 0);
    for (const t of deadKnown) if (rem[t] > 0) rem[t] -= 1;

    let slots = enemyPositions.length;
    let total = 0;
    for (const t of ORDER) total += rem[t];
    // типы, о которых есть подсказки, нельзя выбрасывать при подгонке состава
    const required = {};
    if (notes) {
      for (const nt of notes.values()) {
        if (nt && nt.mine) required.dilei = (required.dilei || 0) + 1;
      }
    }
    // В режиме «рефери» состав неизвестен: лишние типы выбрасываем (флаг — последним).
    if (total > slots) {
      const order = ORDER.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = order[i]; order[i] = order[j]; order[j] = t;
      }
      let idx = 0;
      let guard = 0;
      while (total > slots && guard++ < 4000) {
        const t = order[idx % order.length];
        idx++;
        const need = required[t] || 0;
        // флаг всегда есть на доске, пока партия идёт: его не выбрасываем никогда
        const keepFlag = t === 'junqi';
        if (rem[t] > need && !keepFlag) { rem[t] -= 1; total -= 1; }
      }
    }
    while (total < slots) { rem.paizhang += 1; total += 1; }

    const pick = arr => arr[Math.floor(rng() * arr.length)];
    const takeFrom = (pool, t) => { const i = pool.indexOf(t); if (i >= 0) { pool.splice(i, 1); return true; } return false; };

    return function sample() {
      const b = base.slice();
      const pool = [];
      for (const t of ORDER) for (let k = 0; k < rem[t]; k++) pool.push(t);

      const pending = enemyPositions.slice();
      const takePos = pos => { const i = pending.indexOf(pos); if (i >= 0) pending.splice(i, 1); };

      // 1. мины и известные нижние границы из боёв
      for (const pos of enemyPositions.slice()) {
        const nt = notes && notes.get(pos);
        if (!nt) continue;
        if (nt.mine && takeFrom(pool, 'dilei')) {
          b[pos] = codeOf(enemy, 'dilei');
          takePos(pos);
          continue;
        }
        if (nt.minV) {
          const cand = pool.filter(t => RANK[TI[t]] >= nt.minV && RANK[TI[t]] > 0);
          if (cand.length) {
            const t = pick(cand);
            takeFrom(pool, t);
            b[pos] = codeOf(enemy, t);
            takePos(pos);
          }
        }
      }

      // 2. флаг обязан стоять в ставке
      if (pool.indexOf('junqi') >= 0) {
        const hqFree = pending.filter(p => QI.HQ_FLAG[p] && !(notes && notes.get(p)));
        if (hqFree.length) {
          const pos = pick(hqFree);
          takeFrom(pool, 'junqi');
          b[pos] = codeOf(enemy, 'junqi');
          takePos(pos);
        }
      }

      // 3. мины — только в двух задних рядах противника
      const backRows = enemy === 'red' ? [11, 12] : [1, 2];
      let minesLeft = pool.filter(t => t === 'dilei').length;
      while (minesLeft > 0) {
        const cand = pending.filter(p => backRows.indexOf(QI.rowOf(p)) >= 0);
        if (!cand.length) break;
        const pos = pick(cand);
        takeFrom(pool, 'dilei');
        b[pos] = codeOf(enemy, 'dilei');
        takePos(pos);
        minesLeft--;
      }

      // 4. остальное — случайно
      for (let i = pending.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = pending[i]; pending[i] = pending[j]; pending[j] = t;
      }
      let k = 0;
      for (const pos of pending) {
        const t = k < pool.length ? pool[k++] : 'paizhang';
        b[pos] = codeOf(enemy, t);
      }
      return b;
    };
  }

  /* ---------- публичный выбор хода ---------- */
  function chooseMove(opts) {
    const {
      view, side, level = 'medium', budgetMs,
      deadKnown = [], notes = null, rng = Math.random,
    } = opts;

    const cfg = LEVELS[level] || LEVELS.medium;
    const budget = budgetMs || cfg.budget;
    const deadline = Date.now() + budget;
    const sample = boardFromView(view, side, deadKnown, notes, rng);

    const votes = new Map();
    let count = 0;
    while (count < cfg.samples) {
      if (count > 0 && Date.now() > deadline) break;
      const b = sample();
      const r = rootSearch(b, side, cfg.depth, rng, cfg.noise);
      count++;
      if (!r) break;
      const key = r.move.from * 64 + r.move.to;
      const v = votes.get(key) || { move: r.move, n: 0, sum: 0 };
      v.n++;
      v.sum += r.score;
      votes.set(key, v);
    }

    let best = null;
    for (const v of votes.values()) {
      if (!best || v.n > best.n || (v.n === best.n && v.sum > best.sum)) best = v;
    }
    if (best) return best.move;

    const legal = QI.allMoves(view, side);
    return legal.length ? { from: legal[0].from, to: legal[0].to } : null;
  }

  return {
    chooseMove,
    LEVELS,
    // внутренности для тестов и диагностики
    __debug: { genMoves, apply, unapply, evalBoard, boardFromView, search, fightCode, WIN, VAL, RANK },
  };
};
