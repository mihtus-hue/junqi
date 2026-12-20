// 军棋 · Цзюньци — ИИ для одиночной игры.
//
// Принципы:
//  1) ИИ НЕ видит истинное состояние. Он получает тот же срез, что и человек:
//     свои фигуры целиком, чужие — закрытыми, плюс публичные выводы (вскрытые
//     погибшие, заметки из боёв, история движения). Всё остальное — догадки.
//  2) Неизвестные фигуры достраиваются правдоподобно (PIMC): несколько раскладов,
//     в каждом поиск, затем выбор хода по среднему и худшим раскладам (CVaR).
//  3) Поиск: iterative deepening с бюджетом времени, quiescence после взятий,
//     таблица транспозиций, сортировка ходов (взятия, killer, history).
//  4) Оценка: материал с ролевыми весами, лагеря/рельсы, защита флага, давление
//     на чужой флаг, сапёры против мин, бомбы против старших.
//
// Уровни: easy / medium / hard / expert — различаются глубиной, числом выборок,
// бюджетом времени, quiescence и отношением к риску.

export const AI = (QI) => {
  'use strict';

  const N = QI.N;
  const ORDER = QI.ORDER;
  const TI = {};
  ORDER.forEach((t, i) => { TI[t] = i; });

  // веса по ORDER: 司令…工兵, бомба, мина, флаг
  const VAL = [130, 95, 72, 56, 42, 30, 22, 14, 26, 32, 18, 0];
  const RANK = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0];
  const RED_BASE = 1, BLUE_BASE = 13;

  const codeOf = (side, t) => (side === 'red' ? RED_BASE : BLUE_BASE) + TI[t];
  const tOf = c => (c - 1) % 12;
  const isRedCode = c => c > 0 && c < BLUE_BASE;
  const typeOfCode = c => ORDER[tOf(c)];
  const rankOfCode = c => RANK[tOf(c)];

  const RAIL_LINK = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) for (const j of QI.RAIL_FLAT[i]) RAIL_LINK[i * N + j] = 1;

  // таблицы для быстрой оценки: продвижение и близость к ставкам
  const ADV = {
    red: Float32Array.from({ length: N }, (_, i) => (12 - QI.rowOf(i)) * 0.5),
    blue: Float32Array.from({ length: N }, (_, i) => (QI.rowOf(i) - 1) * 0.5),
  };
  const HQ = { red: [QI.idx(12, 2), QI.idx(12, 4)], blue: [QI.idx(1, 2), QI.idx(1, 4)] };
  const nearTable = (hqs, dist) => {
    const t = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      for (const h of hqs) {
        if (Math.abs(QI.rowOf(i) - QI.rowOf(h)) + Math.abs(QI.colOf(i) - QI.colOf(h)) <= dist) { t[i] = 1; break; }
      }
    }
    return t;
  };
  const NEAR = {
    red: { 2: nearTable(HQ.red, 2), 4: nearTable(HQ.red, 4) },
    blue: { 2: nearTable(HQ.blue, 2), 4: nearTable(HQ.blue, 4) },
  };
  const GUARD = Array.from({ length: N }, (_, i) => QI.ADJ_FLAT[i]);

  const WIN = 900000;
  const INF = 1e9;

  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

  // 4 уровня: не только глубина, но и бюджет, выборки и отношение к риску
  const LEVELS = {
    easy:   { maxDepth: 1, samples: 1, blunder: 0.30, budgetMs: 60,  q: 0, risk: 0,    info: 0,  openPlies: 2, openMargin: 40 },
    medium: { maxDepth: 2, samples: 3, blunder: 0.12, budgetMs: 120, q: 1, risk: 0,    info: 4,  openPlies: 3, openMargin: 25 },
    hard:   { maxDepth: 3, samples: 3, blunder: 0.03, budgetMs: 350, q: 1, risk: 0.25, info: 8,  openPlies: 4, openMargin: 15 },
    expert: { maxDepth: 6, samples: 4, blunder: 0,    budgetMs: 600, q: 1, risk: 0.25, info: 10, openPlies: 5, openMargin: 10 },
  };

  /* ---------- Zobrist ---------- */
  const ZOB = new Int32Array(25 * N);
  {
    let s = 0x2f6e2b1 >>> 0;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s ^ (s >>> 13)) | 0;
    };
    for (let i = 0; i < ZOB.length; i++) ZOB[i] = rnd();
  }
  const SIDE_KEY = 0x5bd1e995;

  function hashBoard(b) {
    let h = 0;
    for (let i = 0; i < N; i++) {
      const c = b[i];
      if (c) h ^= ZOB[c * N + i];
    }
    return h;
  }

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
  function evalBoard(b, side, st) {
    const red = side === 'red';
    const flags = (st && st.flags) || {};
    const myFlagShown = !!flags[side];
    const opFlagShown = !!flags[QI.other(side)];
    let myFlag = -1, opFlag = -1;
    let opMines = 0, opHigh = 0;

    for (let i = 0; i < N; i++) {
      const c = b[i];
      if (!c) continue;
      const t = typeOfCode(c);
      const my = isRedCode(c) === red;
      if (t === 'junqi') { if (my) myFlag = i; else opFlag = i; continue; }
      if (!my) {
        if (t === 'dilei') opMines++;
        else if (RANK[TI[t]] >= 7) opHigh++;
      }
    }
    if (opFlag < 0) return WIN;
    if (myFlag < 0) return -WIN;

    const bombVal = 12 + 7 * opHigh;
    const engVal = 10 + 6 * opMines;
    const adv = red ? ADV.red : ADV.blue;
    const myNear2 = red ? NEAR.red[2] : NEAR.blue[2];
    const myNear4 = red ? NEAR.red[4] : NEAR.blue[4];
    const opNear2 = red ? NEAR.blue[2] : NEAR.red[2];
    const opNear4 = red ? NEAR.blue[4] : NEAR.red[4];
    let score = 0;

    for (let i = 0; i < N; i++) {
      const c = b[i];
      if (!c) continue;
      const t = typeOfCode(c);
      const my = isRedCode(c) === red;
      if (t === 'junqi') continue;

      let v;
      if (t === 'zhadan') v = bombVal;
      else if (t === 'gongbing') v = engVal;
      else v = VAL[TI[t]];
      // гибель главкома при скрытом флаге почти наверняка выдаёт ставку — он дороже
      if (t === 'siling') v += myFlagShown ? 5 : 25;
      if (t === 'gongbing') v += opFlagShown ? 8 : 0;

      if (t === 'dilei') {
        // мина ценна рядом со своим флагом: своя — плюс, чужая — минус
        const near2 = my ? myNear2 : opNear2;
        const near4 = my ? myNear4 : opNear4;
        if (near2[i]) v += 10;
        else if (near4[i]) v += 3;
      } else if (!QI.HQ_FLAG[i]) {
        v += adv[i];
        if (QI.CAMP_FLAG[i]) v += 6;
        if (QI.RAIL_NODE_FLAG[i]) {
          const r = RANK[TI[t]];
          if (r >= 7) v -= 8;
          else if (t === 'gongbing') v += 4;
          else if (r >= 4) v -= 2;
        }
      }
      score += my ? v : -v;

      // давление на мой флаг и моё давление на чужой
      if (!my) {
        if (myNear2[i]) score -= t === 'gongbing' ? (myFlagShown ? 22 : 16) : (myFlagShown ? 14 : 10);
        else if (myNear4[i]) score -= t === 'gongbing' ? (myFlagShown ? 9 : 6) : (myFlagShown ? 4 : 3);
      } else {
        if (opNear2[i]) score += t === 'gongbing' ? (opFlagShown ? 14 : 9) : (opFlagShown ? 8 : 4);
        else if (opNear4[i]) score += opFlagShown ? 4 : 2;
      }
    }

    // свои фигуры рядом с флагом — прикрытие
    for (const j of GUARD[myFlag]) {
      const c = b[j];
      if (c && isRedCode(c) === red) score += myFlagShown ? 12 : 8;
    }
    // чужие фигуры рядом с их флагом — тоже прикрытие, но для соперника
    for (const j of GUARD[opFlag]) {
      const c = b[j];
      if (c && isRedCode(c) !== red) score -= opFlagShown ? 12 : 8;
    }
    return score;
  }

  /* ---------- поиск ---------- */
  function capValue(b, mv) {
    const d = b[mv & 63];
    return d ? VAL[TI[typeOfCode(d)]] : 0;
  }

  function scoreMove(b, mv, st, ply) {
    const to = mv & 63;
    const d = b[to];
    let s = 0;
    if (d) {
      const dt = typeOfCode(d);
      if (dt === 'junqi') return 1e9;
      s += 10000 + VAL[TI[dt]] * 10 - VAL[TI[typeOfCode(b[mv >> 6])]];
    }
    const k = st.killers[ply];
    if (k) {
      if (k[0] === mv) s += 900;
      else if (k[1] === mv) s += 800;
    }
    s += st.hist[mv] || 0;
    return s;
  }

  function makeState(cfg, deadline, flags) {
    return {
      deadline,
      q: cfg.q,
      noTt: !!cfg.noTt,
      flags: flags || { red: false, blue: false },
      nodes: 0,
      timeout: false,
      tt: new Map(),
      killers: [],
      hist: new Int32Array(N * N),
    };
  }

  function qsearch(b, side, alpha, beta, ply, st, qd) {
    st.nodes++;
    if ((st.nodes & 511) === 0 && now() > st.deadline) { st.timeout = true; return 0; }
    const stand = evalBoard(b, side, st);
    if (qd <= 0) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;

    const moves = genMoves(b, side).filter(mv => b[mv & 63]);
    if (!moves.length) return stand;
    moves.sort((x, y) => capValue(b, y) - capValue(b, x));

    let best = stand;
    for (const mv of moves) {
      if (st.timeout) return 0;
      const from = mv >> 6, to = mv & 63;
      const a = b[from], d = b[to];
      const u = apply(b, mv);
      let sc;
      if (u.res === 3) sc = WIN - ply;
      else sc = -qsearch(b, QI.other(side), -beta, -alpha, ply + 1, st, qd - 1);
      unapply(b, u);
      if (st.timeout) return 0;
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    return best;
  }

  function search(b, side, depth, alpha, beta, ply, h, st) {
    st.nodes++;
    if ((st.nodes & 511) === 0 && now() > st.deadline) { st.timeout = true; return 0; }
    if (depth <= 0) return st.q ? qsearch(b, side, alpha, beta, ply, st, st.q) : evalBoard(b, side, st);

    const key = h ^ (side === 'red' ? 0 : SIDE_KEY);
    const hit = st.tt.get(key);
    let ttMove = 0;
    if (hit && !st.noTt) {
      if (hit.depth >= depth) {
        if (hit.flag === 0) return hit.score;
        if (hit.flag === 1 && hit.score >= beta) return hit.score;
        if (hit.flag === 2 && hit.score <= alpha) return hit.score;
      }
      ttMove = hit.move;
    }

    const moves = genMoves(b, side);
    if (!moves.length) return -WIN + ply;
    moves.sort((x, y) => scoreMove(b, y, st, ply) - scoreMove(b, x, st, ply));
    if (ttMove) {
      const i = moves.indexOf(ttMove);
      if (i > 0) { moves.splice(i, 1); moves.unshift(ttMove); }
    }

    const alpha0 = alpha;
    let best = -INF, bestMv = 0;
    for (const mv of moves) {
      if (st.timeout) return 0;
      const from = mv >> 6, to = mv & 63;
      const a = b[from], d = b[to];
      let nh = h ^ ZOB[a * N + from] ^ ZOB[a * N + to];
      if (d) nh ^= ZOB[d * N + to];
      const u = apply(b, mv);
      let sc;
      if (u.res === 3) sc = WIN - ply;
      else sc = -search(b, QI.other(side), depth - 1, -beta, -alpha, ply + 1, nh, st);
      unapply(b, u);
      if (st.timeout) return 0;
      if (sc > best) { best = sc; bestMv = mv; }
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) {
        if (!d) {
          const k = st.killers[ply] || (st.killers[ply] = [0, 0]);
          if (k[0] !== mv) { k[1] = k[0]; k[0] = mv; }
          st.hist[mv] += depth * depth;
        }
        break;
      }
    }
    const flag = best <= alpha0 ? 2 : best >= beta ? 1 : 0;
    if (!st.noTt && st.tt.size < 300000) st.tt.set(key, { depth, score: best, flag, move: bestMv });
    return best;
  }

  function rootDepth(b, side, depth, st) {
    const moves = genMoves(b, side);
    if (!moves.length) return null;
    moves.sort((x, y) => scoreMove(b, y, st, 0) - scoreMove(b, x, st, 0));

    let bestMv = moves[0], best = -INF;
    const scores = new Array(moves.length);
    let h = hashBoard(b);
    // полное окно для каждого корневого хода: иначе в PIMC остаются только
    // «лучшие в своём раскладе» ходы, и средние по раскладам смещаются.
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      if (st.timeout) return null;
      const from = mv >> 6, to = mv & 63;
      const a = b[from], d = b[to];
      let nh = h ^ ZOB[a * N + from] ^ ZOB[a * N + to];
      if (d) nh ^= ZOB[d * N + to];
      const u = apply(b, mv);
      let sc;
      if (u.res === 3) sc = WIN;
      else sc = -search(b, QI.other(side), depth - 1, -INF, INF, 1, nh, st);
      unapply(b, u);
      if (st.timeout) return null;
      scores[i] = sc;
      if (sc > best) { best = sc; bestMv = mv; }
    }
    return { move: { from: bestMv >> 6, to: bestMv & 63 }, score: best, moves, scores };
  }

  function searchSample(b, side, maxDepth, st) {
    let best = null;
    for (let d = 1; d <= maxDepth; d++) {
      const r = rootDepth(b, side, d, st);
      if (st.timeout) break;
      if (!r) return best;
      best = r;
      if (Math.abs(r.score) >= WIN - 1000) break;
    }
    return best;
  }

  /* ---------- доска из среза + выборка раскладов ---------- */
  // history: { movedIds:Set, turnedIds:Set } — публичная история движения.
  // Фигура, которая ходила, не может быть миной или флагом; поворот на рельсах
  // возможен только у сапёра. Это резко сокращает пространство раскладов.
  function boardFromView(view, side, deadKnown, notes, history, rng) {
    const enemy = QI.other(side);
    const base = new Int8Array(N);
    const enemyPositions = [];
    const ids = {};
    const knownEnemy = {};

    for (let i = 0; i < N; i++) {
      const p = view.pieces[i];
      if (!p) continue;
      if (p.side === side) base[i] = codeOf(side, p.type);
      else if (p.type) {
        base[i] = codeOf(enemy, p.type);
        knownEnemy[p.type] = (knownEnemy[p.type] || 0) + 1;
      } else {
        enemyPositions.push(i);
        ids[i] = p.id;
      }
    }

    // точная позиция: у соперника не осталось скрытых фигур
    if (!enemyPositions.length) {
      return { sample: () => base.slice(), unknown: 0, exact: true };
    }

    // Состав неизвестных: полный набор минус вскрытые на доске и вскрытые погибшие.
    const rem = {};
    for (const t of ORDER) rem[t] = QI.TYPE[t].n - (knownEnemy[t] || 0);
    for (const t of deadKnown) if (rem[t] > 0) rem[t] -= 1;

    let slots = enemyPositions.length;
    let total = 0;
    for (const t of ORDER) total += rem[t];
    // раскрытый флаг означает, что главком соперника погиб, даже если в «Закрытой»
    // тип погибшей фигуры не объявлен
    if (view.flags && view.flags[enemy] && !deadKnown.includes('siling') && rem.siling > 0) {
      rem.siling -= 1;
      total -= 1;
    }

    const required = {};
    if (notes) {
      for (const nt of notes.values()) {
        if (nt && nt.mine) required.dilei = (required.dilei || 0) + 1;
      }
    }
    // В «Закрытой» состав неизвестен: лишние типы выбрасываем (флаг — последним).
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
        if (rem[t] > need && t !== 'junqi') { rem[t] -= 1; total -= 1; }
      }
    }
    while (total < slots) { rem.paizhang += 1; total += 1; }

    const moved = (history && history.movedIds) || null;
    const turned = (history && history.turnedIds) || null;
    const backRows = enemy === 'red' ? [11, 12] : [1, 2];

    function sample() {
      const b = base.slice();
      const pool = [];
      for (const t of ORDER) for (let k = 0; k < rem[t]; k++) pool.push(t);

      const pending = enemyPositions.slice();
      const take = t => {
        const i = pool.indexOf(t);
        if (i >= 0) { pool.splice(i, 1); return true; }
        return false;
      };
      const takePos = pos => {
        const i = pending.indexOf(pos);
        if (i >= 0) { pending.splice(i, 1); return true; }
        return false;
      };
      const setAt = (pos, t) => {
        b[pos] = codeOf(enemy, t);
        takePos(pos);
      };
      const canBeMine = pos => backRows.indexOf(QI.rowOf(pos)) >= 0 && !(moved && moved.has(ids[pos]));
      const canBeFlag = pos => QI.HQ_FLAG[pos] && !(moved && moved.has(ids[pos]));

      // 1. поворот на рельсах = сапёр
      if (turned && turned.size) {
        for (const pos of enemyPositions.slice()) {
          if (!turned.has(ids[pos])) continue;
          if (take('gongbing')) setAt(pos, 'gongbing');
        }
      }

      // 2. известные мины и нижние границы из боёв
      for (const pos of pending.slice()) {
        const nt = notes && notes.get(pos);
        if (!nt) continue;
        if (nt.mine && take('dilei')) { setAt(pos, 'dilei'); continue; }
        if (nt.minV) {
          const cand = pool.filter(t => RANK[TI[t]] >= nt.minV && RANK[TI[t]] > 0);
          if (cand.length) {
            const t = cand[Math.floor(rng() * cand.length)];
            take(t);
            setAt(pos, t);
          }
        }
      }

      // 3. флаг обязан стоять в ставке и никогда не ходил
      if (pool.indexOf('junqi') >= 0) {
        const hqFree = pending.filter(p => canBeFlag(p) && !(notes && notes.get(p)));
        if (hqFree.length) {
          take('junqi');
          setAt(hqFree[Math.floor(rng() * hqFree.length)], 'junqi');
        }
      }

      // 4. мины — только в двух задних рядах и только на неходивших
      let minesLeft = pool.filter(t => t === 'dilei').length;
      for (const pos of pending.slice()) {
        if (minesLeft <= 0) break;
        if (!canBeMine(pos)) continue;
        if (notes && notes.get(pos)) continue;
        take('dilei');
        setAt(pos, 'dilei');
        minesLeft--;
      }

      // 5. остальное: случайно, но с учётом запретов
      for (let i = pending.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = pending[i]; pending[i] = pending[j]; pending[j] = t;
      }
      for (const pos of pending.slice()) {
        const allowed = pool.filter(t => {
          if (t === 'junqi') return canBeFlag(pos);
          if (t === 'dilei') return canBeMine(pos);
          return true;
        });
        const pick = allowed.length ? allowed[Math.floor(rng() * allowed.length)] : 'paizhang';
        take(pick);
        b[pos] = codeOf(enemy, pick);
        takePos(pos);
      }
      return b;
    }

    return { sample, unknown: enemyPositions.length, exact: false };
  }

  /* ---------- публичный выбор хода ---------- */
  let lastRun = null;

  function chooseMove(opts) {
    const {
      view, side, level = 'medium', budgetMs,
      deadKnown = [], notes = null, history = null, moveNumber = 99, rng = Math.random,
    } = opts;

    // opts.cfg — только для замеров и отладки (переопределение параметров уровня)
    const cfg = { ...(LEVELS[level] || LEVELS.medium), ...(opts.cfg || {}) };
    const budget = Math.max(10, budgetMs || cfg.budgetMs);
    // при малом бюджете выгоднее меньше раскладов, но глубже
    const samples = cfg.samples <= 1
      ? 1
      : Math.max(2, Math.min(cfg.samples, Math.round(cfg.samples * Math.sqrt(budget / cfg.budgetMs))));
    const started = now();
    const deadline = started + budget * 0.92;
    const belief = boardFromView(view, side, deadKnown, notes, history, rng);
    const flags = view.flags || { red: false, blue: false };

    // цели на скрытых клетках: атака по ним даёт информацию о противнике
    const unknownTargets = new Set();
    for (let i = 0; i < N; i++) {
      const p = view.pieces[i];
      if (p && p.side !== side && !p.type) unknownTargets.add(i);
    }

    let results = new Map(); // ход -> массив оценок по раскладам
    let roundsDone = 0;
    let samplesUsed = 0;

    const mergeRound = (target, r) => {
      for (let i = 0; i < r.moves.length; i++) {
        const mv = r.moves[i];
        const key = (mv >> 6) * 64 + (mv & 63);
        const arr = target.get(key) || [];
        arr.push(r.scores[i]);
        target.set(key, arr);
      }
    };

    if (belief.exact) {
      const st = makeState(cfg, deadline, flags);
      st.q = Math.max(cfg.q, 3);
      const b = belief.sample();
      const r = searchSample(b, side, cfg.maxDepth + 2, st);
      if (r) return { from: r.move.from, to: r.move.to };
    } else {
      // PIMC с прогрессивным углублением: сначала все расклады на глубину 1,
      // затем все на глубину 2 и т.д. Так расклады сравниваются на одной глубине,
      // а не «первый глубоко, остальные мелко».
      let lastRoundMs = 0;
      for (let d = 1; d <= cfg.maxDepth; d++) {
        const roundStart = now();
        const round = new Map();
        const st = makeState(cfg, deadline, flags);
        let complete = true;
        for (let s = 0; s < samples; s++) {
          const b = belief.sample();
          const r = rootDepth(b, side, d, st);
          if (!r || st.timeout) { complete = false; break; }
          mergeRound(round, r);
          samplesUsed++;
        }
        if (!complete) break;
        results = round;
        roundsDone = d;
        lastRoundMs = now() - roundStart;
        if (d < cfg.maxDepth) {
          const nextEstimate = lastRoundMs * 2.6 + 2;
          if (now() - started + nextEstimate > budget * 0.92) break;
        }
        if (now() > deadline) break;
      }
      if (!results.size) {
        // минимальный запасной вариант: глубина 1 на одном раскладе
        const b = belief.sample();
        const st = makeState(cfg, now() + 30, flags);
        const r = rootDepth(b, side, 1, st);
        if (r) results.set(r.move.from * 64 + r.move.to, [r.score]);
      }
      // остаток бюджета — на дополнительные расклады той же глубины:
      // больше выборок уменьшает разброс, не теряя достигнутую глубину
      if (results.size && roundsDone > 0) {
        while (now() < deadline - 6) {
          // Дополнительный расклад не должен обрывать весь добор из-за
          // фиксированного короткого среза: используем остаток бюджета.
          const st = makeState(cfg, deadline, flags);
          const b = belief.sample();
          const r = rootDepth(b, side, roundsDone, st);
          if (!r || st.timeout) break;
          mergeRound(results, r);
          samplesUsed++;
        }
      }
    }

    lastRun = {
      level,
      maxDepth: cfg.maxDepth,
      q: cfg.q,
      budgetMs: budget,
      blunder: cfg.blunder,
      rounds: roundsDone,
      samples: samplesUsed,
      exact: belief.exact,
      unknown: belief.unknown,
      elapsed: +(now() - started).toFixed(1),
    };

    if (!results.size) {
      const legal = QI.allMoves(view, side);
      return legal.length ? { from: legal[0].from, to: legal[0].to } : null;
    }

    const candidates = [];
    for (const [key, scores] of results) {
      const sorted = scores.slice().sort((a, b) => a - b);
      const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
      const worstCount = Math.max(1, Math.floor(sorted.length * 0.25));
      const worst = sorted.slice(0, worstCount).reduce((a, b) => a + b, 0) / worstCount;
      let value = (1 - cfg.risk) * mean + cfg.risk * worst;
      const to = key & 63;
      if (unknownTargets.has(to)) value += cfg.info;
      candidates.push({ from: key >> 6, to, value });
    }

    candidates.sort((a, b) => b.value - a.value);
    let chosen = candidates[0];

    if (lastRun) {
      lastRun.top = candidates.slice(0, 5).map(c => ({
        move: QI.cellName(c.from) + '->' + QI.cellName(c.to),
        value: +c.value.toFixed(1),
      }));
    }

    // разнообразие первых ходов: среди почти равных вариантов выбираем случайно
    if (moveNumber < cfg.openPlies && candidates.length > 1) {
      const pool = candidates.filter(c => c.value >= chosen.value - cfg.openMargin);
      if (pool.length > 1) chosen = pool[Math.floor(rng() * pool.length)];
    }

    if (cfg.blunder && candidates.length > 1 && rng() < cfg.blunder) {
      // Намеренная ошибка слабого уровня: выбираем один из ближайших
      // альтернативных ходов, но не лучший.
      const pool = candidates.slice(1, 1 + Math.min(3, candidates.length - 1));
      chosen = pool[Math.floor(rng() * pool.length)];
    }

    return { from: chosen.from, to: chosen.to };
  }

  return {
    chooseMove,
    LEVELS,
    // внутренности для тестов и диагностики
    __debug: {
      genMoves, apply, unapply, evalBoard, boardFromView, search, qsearch, fightCode, hashBoard,
      rootDepth, makeState, WIN, VAL, RANK, ZOB,
      lastRun: () => lastRun,
    },
  };
};
