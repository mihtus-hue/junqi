// 军棋 · Цзюньци — движок правил.
// Единый источник истины: его импортирует сервер и онлайн-клиент,
// а в автономный junqi.html он вставляется сборщиком build.mjs.
//
// Ключевое отличие от автономной версии: у каждой фигуры есть стабильный id,
// чтобы сервер мог скрывать чужие фигуры и открывать их по мере вскрытия.

export const QI = (() => {
  'use strict';

  const ROWS = 12, COLS = 5, N = ROWS * COLS;

  const idx = (r, c) => (r - 1) * COLS + (c - 1);
  const rowOf = i => Math.floor(i / COLS) + 1;
  const colOf = i => (i % COLS) + 1;
  const cellName = i => 'ABCDE'[colOf(i) - 1] + rowOf(i);
  const other = s => (s === 'red' ? 'blue' : 'red');

  const TYPE = {
    siling:    { name: 'Главком',    v: 9, n: 1, ins: { k: 'star', n: 3, big: 1 } },
    junzhang:  { name: 'Генерал',    v: 8, n: 1, ins: { k: 'star', n: 2, big: 1 } },
    shizhang:  { name: 'Комдив',     v: 7, n: 2, ins: { k: 'star', n: 1, big: 1 } },
    lvzhang:   { name: 'Комбриг',    v: 6, n: 2, ins: { k: 'star', n: 3 } },
    tuanzhang: { name: 'Полковник',  v: 5, n: 2, ins: { k: 'star', n: 2 } },
    yingzhang: { name: 'Майор',      v: 4, n: 2, ins: { k: 'star', n: 1 } },
    lianzhang: { name: 'Капитан',    v: 3, n: 3, ins: { k: 'chev', n: 3 } },
    paizhang:  { name: 'Лейтенант',  v: 2, n: 3, ins: { k: 'chev', n: 2 } },
    gongbing:  { name: 'Сапёр',      v: 1, n: 3, ins: { k: 'chev', n: 1 } },
    zhadan:    { name: 'Бомба',      v: 0, n: 2, sym: 'bomb' },
    dilei:     { name: 'Мина',       v: 0, n: 3, sym: 'mine' },
    junqi:     { name: 'Флаг',       v: 0, n: 1, sym: 'flag' },
  };
  const ORDER = Object.keys(TYPE);

  /* ---------- геометрия доски ---------- */
  const CAMP_CELLS = [[3, 2], [3, 4], [4, 3], [5, 2], [5, 4], [8, 2], [8, 4], [9, 3], [10, 2], [10, 4]];
  const HQ_CELLS = [[1, 2], [1, 4], [12, 2], [12, 4]];
  const CAMPS = new Set(CAMP_CELLS.map(([r, c]) => idx(r, c)));
  const HQS = new Set(HQ_CELLS.map(([r, c]) => idx(r, c)));
  const isCamp = i => CAMPS.has(i);
  const isHQ = i => HQS.has(i);

  const SIDE_ROWS = { blue: [1, 2, 3, 4, 5, 6], red: [7, 8, 9, 10, 11, 12] };
  const FRONT_ROW = { blue: 6, red: 7 };
  const BACK_ROWS = { blue: [1, 2], red: [11, 12] };

  const ADJ = new Map();        // одношаговые переходы: дороги + диагонали у лагерей
  const RAIL = new Map();       // железнодорожные связи
  const RAIL_EDGE = new Set();  // ключи рёбер для отрисовки
  const RAIL_NODES = new Set();

  const ekey = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
  function link(map, a, b) {
    let sa = map.get(a); if (!sa) { sa = new Set(); map.set(a, sa); }
    let sb = map.get(b); if (!sb) { sb = new Set(); map.set(b, sb); }
    sa.add(b); sb.add(a);
  }
  function railLink(a, b) {
    link(RAIL, a, b);
    RAIL_EDGE.add(ekey(a, b));
    RAIL_NODES.add(a); RAIL_NODES.add(b);
  }

  // железная дорога: четыре горизонтали и две крайние колонны + короткий отрезок в центре
  for (const r of [2, 6, 7, 11]) for (let c = 1; c < COLS; c++) railLink(idx(r, c), idx(r, c + 1));
  for (const c of [1, 5]) for (let r = 2; r < 11; r++) railLink(idx(r, c), idx(r + 1, c));
  railLink(idx(6, 3), idx(7, 3));

  // дороги: горизонтали везде
  for (let r = 1; r <= ROWS; r++) for (let c = 1; c < COLS; c++) link(ADJ, idx(r, c), idx(r, c + 1));
  // вертикали — кроме перевалов в колоннах B и D
  for (let r = 1; r < ROWS; r++) for (let c = 1; c <= COLS; c++) {
    if (r === 6 && (c === 2 || c === 4)) continue;
    link(ADJ, idx(r, c), idx(r + 1, c));
  }
  // диагонали — только через лагеря
  for (const [r, c] of CAMP_CELLS) {
    for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 1 && rr <= ROWS && cc >= 1 && cc <= COLS) link(ADJ, idx(r, c), idx(rr, cc));
    }
  }

  const EDGES = (() => {
    const seen = new Set(), out = [];
    for (const [a, set] of ADJ) {
      for (const b of set) {
        const k = ekey(a, b);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push([a, b, RAIL_EDGE.has(k)]);
      }
    }
    return out;
  })();

  // Плоские структуры для быстрого поиска ИИ: без Map/Set в горячем цикле.
  const ADJ_FLAT = [];
  const RAIL_FLAT = [];
  const RAIL_NODE_FLAG = new Uint8Array(N);
  const CAMP_FLAG = new Uint8Array(N);
  const HQ_FLAG = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    ADJ_FLAT.push([...(ADJ.get(i) || [])]);
    RAIL_FLAT.push([...(RAIL.get(i) || [])]);
    RAIL_NODE_FLAG[i] = RAIL.has(i) ? 1 : 0;
    CAMP_FLAG[i] = CAMPS.has(i) ? 1 : 0;
    HQ_FLAG[i] = HQS.has(i) ? 1 : 0;
  }

  function sideSquares(side) {
    const out = [];
    for (const r of SIDE_ROWS[side]) {
      for (let c = 1; c <= COLS; c++) {
        const i = idx(r, c);
        if (!CAMPS.has(i)) out.push(i);
      }
    }
    return out;
  }

  /* ---------- расстановка ---------- */
  function shuffle(a, rng) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function generateSetup(side, rng) {
    rng = rng || Math.random;
    const squares = sideSquares(side);
    const hqs = squares.filter(isHQ);
    const flagSq = hqs[Math.floor(rng() * hqs.length)];

    const minePool = shuffle(squares.filter(s => !isHQ(s) && BACK_ROWS[side].indexOf(rowOf(s)) >= 0), rng);
    const mines = minePool.slice(0, TYPE.dilei.n);

    const taken = new Set([flagSq].concat(mines));
    const bombPool = shuffle(squares.filter(s => !taken.has(s) && rowOf(s) !== FRONT_ROW[side]), rng);
    const bombs = bombPool.slice(0, TYPE.zhadan.n);
    bombs.forEach(s => taken.add(s));

    const rest = [];
    for (const t of ORDER) {
      let n = TYPE[t].n;
      if (t === 'junqi') n -= 1;
      if (t === 'dilei') n -= mines.length;
      if (t === 'zhadan') n -= bombs.length;
      for (let k = 0; k < n; k++) rest.push(t);
    }
    shuffle(rest, rng);

    const free = shuffle(squares.filter(s => !taken.has(s)), rng);
    const pieces = {};
    pieces[flagSq] = { side, type: 'junqi' };
    mines.forEach(s => { pieces[s] = { side, type: 'dilei' }; });
    bombs.forEach(s => { pieces[s] = { side, type: 'zhadan' }; });
    free.forEach((s, k) => { pieces[s] = { side, type: rest[k] }; });
    return pieces;
  }

  /* ---------- идентификаторы фигур ---------- */
  let pieceSeq = 0;
  const nextId = () => ++pieceSeq;

  // Проставляет id всем фигурам в наборе (вход — объект «позиция → фигура»).
  function assignIds(pieces) {
    for (const k in pieces) {
      if (!pieces[k].id) pieces[k].id = nextId();
    }
    return pieces;
  }

  function createGame(rng) {
    rng = rng || Math.random;
    const pieces = Object.assign({}, generateSetup('red', rng), generateSetup('blue', rng));
    return {
      pieces: assignIds(pieces),
      turn: 'red',
      flagShown: { red: false, blue: false },
      flagReveal: true,
    };
  }

  /* ---------- срез для конкретного игрока (скрытые фигуры) ---------- */
  // Свои фигуры видны целиком, чужие — только если их id уже вскрыт.
  function publicView(state, side, revealed) {
    const rev = revealed instanceof Set ? revealed : new Set(revealed || []);
    const flags = state.flagShown || {};
    const pieces = {};
    for (const k in state.pieces) {
      const p = state.pieces[k];
      // погиб главком — его флаг раскрыт всем, независимо от общего правила нераскрытия
      const flagOpen = p.type === 'junqi' && !!flags[p.side];
      if (p.side === side || rev.has(p.id) || flagOpen) {
        pieces[k] = { id: p.id, side: p.side, type: p.type };
      } else {
        pieces[k] = { id: p.id, side: p.side, type: null, hidden: true };
      }
    }
    return { pieces, turn: state.turn, you: side, flags: { red: !!flags.red, blue: !!flags.blue } };
  }

  /* ---------- ходы ---------- */
  function movesFrom(state, from) {
    const out = new Map();
    const p = state.pieces[from];
    if (!p) return [];
    if (p.type === 'junqi' || p.type === 'dilei') return [];
    if (HQS.has(from)) return [];

    const add = (to, path) => {
      const q = state.pieces[to];
      if (q && q.side === p.side) return false;
      if (q && CAMPS.has(to)) return false;         // лагерь защищает стоящую в нём фигуру
      out.set(to, { from, to, capture: !!q, path });
      return !q;
    };

    for (const to of ADJ.get(from) || []) add(to, [from, to]);

    if (RAIL.has(from)) {
      const r0 = rowOf(from), c0 = colOf(from);
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        let r = r0, c = c0, cur = from;
        const path = [from];
        for (;;) {
          r += dr; c += dc;
          if (r < 1 || r > ROWS || c < 1 || c > COLS) break;
          const nxt = idx(r, c);
          const set = RAIL.get(cur);
          if (!set || !set.has(nxt)) break;
          path.push(nxt);
          if (!add(nxt, path.slice())) break;
          cur = nxt;
        }
      }
    }

    if (p.type === 'gongbing' && RAIL.has(from)) {
      const seen = new Set([from]);
      const queue = [from];
      const parent = new Map();
      while (queue.length) {
        const cur = queue.shift();
        for (const nxt of RAIL.get(cur) || []) {
          if (seen.has(nxt)) continue;
          seen.add(nxt);
          parent.set(nxt, cur);
          // восстановление маршрута до исходного пункта
          const path = [nxt];
          let q = cur;
          while (q !== from) {
            path.push(q);
            q = parent.get(q);
            if (q === undefined) break;
          }
          path.push(from);
          path.reverse();
          if (add(nxt, path)) queue.push(nxt);
        }
      }
    }

    return [...out.values()];
  }

  // Маршрут конкретного хода — для анимации и подсветки последнего хода.
  function routePath(state, from, to) {
    const mv = movesFrom(state, from).find(m => m.to === to);
    return mv ? mv.path : null;
  }

  function allMoves(state, side) {
    const out = [];
    for (const k in state.pieces) {
      const i = Number(k);
      if (state.pieces[i].side !== side) continue;
      const list = movesFrom(state, i);
      for (let k2 = 0; k2 < list.length; k2++) out.push(list[k2]);
    }
    return out;
  }

  function randomMove(state, side, rng) {
    const moves = allMoves(state, side);
    if (!moves.length) return null;
    rng = rng || Math.random;
    return moves[Math.floor(rng() * moves.length)];
  }

  /* ---------- бой ---------- */
  function fight(att, def) {
    if (def.type === 'junqi') return 'attacker';
    if (def.type === 'dilei') {
      if (att.type === 'gongbing') return 'attacker';
      if (att.type === 'zhadan') return 'both';
      return 'defender';
    }
    if (att.type === 'zhadan' || def.type === 'zhadan') return 'both';
    const a = TYPE[att.type].v, d = TYPE[def.type].v;
    return a > d ? 'attacker' : a < d ? 'defender' : 'both';
  }

  function applyMove(state, mv) {
    const s = {
      pieces: Object.assign({}, state.pieces),
      turn: state.turn,
      flagShown: Object.assign({ red: false, blue: false }, state.flagShown),
      flagReveal: state.flagReveal !== false,
    };
    const p = s.pieces[mv.from];
    const target = s.pieces[mv.to];
    const ev = {
      from: mv.from, to: mv.to, side: p.side, piece: p.type,
      attackerId: p.id,
      defender: target ? target.type : null,
      defenderId: target ? target.id : null,
      defenderSide: target ? target.side : null,
      result: 'move', winner: null, reason: null, state: s,
    };

    ev.flagRevealed = [];
    if (!target) {
      s.pieces[mv.to] = p;
      delete s.pieces[mv.from];
    } else {
      const res = fight(p, target);
      ev.result = res;
      const dead = res === 'attacker' ? [target] : res === 'defender' ? [p] : [p, target];
      if (res === 'attacker') {
        s.pieces[mv.to] = p;
        delete s.pieces[mv.from];
        if (target.type === 'junqi') { ev.winner = p.side; ev.reason = 'flag'; }
      } else if (res === 'defender') {
        delete s.pieces[mv.from];
      } else {
        delete s.pieces[mv.from];
        delete s.pieces[mv.to];
      }
      // традиционное правило: гибель главкома раскрывает его флаг
      if (s.flagReveal) {
        for (const q of dead) {
          if (q.type === 'siling' && !s.flagShown[q.side]) {
            s.flagShown[q.side] = true;
            ev.flagRevealed.push(q.side);
          }
        }
      }
    }

    if (!ev.winner) {
      s.turn = other(p.side);
      if (allMoves(s, s.turn).length === 0) { ev.winner = p.side; ev.reason = 'stuck'; }
    }
    return ev;
  }

  /* ---------- простой ИИ (для офлайн-версии) ---------- */
  function chooseAiMove(state, side, rng) {
    rng = rng || Math.random;
    const mine = allMoves(state, side);
    if (!mine.length) return null;

    const dir = side === 'red' ? -1 : 1;
    let best = null, bestScore = -Infinity;

    for (const mv of mine) {
      const ev = applyMove(state, mv);
      let score = 0;

      if (ev.defender) {
        score += 40 + TYPE[ev.defender].v * 9;
        if (ev.defender === 'junqi') score += 1e9;
      }
      if (ev.result === 'defender') score -= 30 + TYPE[ev.piece].v * 9;
      if (ev.result === 'both') score -= 14 + TYPE[ev.piece].v * 5;

      // чем может ответить противник на пункт, куда мы встали
      const after = ev.state;
      if (!ev.winner) {
        let worst = 0;
        for (const th of allMoves(after, after.turn)) {
          if (th.to !== ev.to || !th.capture) continue;
          const a = after.pieces[th.from];
          const val = TYPE[a.type] ? TYPE[a.type].v : 0;
          worst = Math.max(worst, 10 + val * 4);
        }
        score -= worst * 0.7;
      }

      // лёгкое продвижение к ставкам противника
      const advance = (rowOf(ev.to) - rowOf(mv.from)) * dir;
      score += advance * 0.5;
      score += rng() * 3.5;

      if (score > bestScore) { bestScore = score; best = mv; }
    }
    return best;
  }

  return {
    ROWS, COLS, N, TYPE, ORDER, CAMPS, HQS, EDGES, RAIL_NODES, RAIL_EDGE,
    ADJ_FLAT, RAIL_FLAT, RAIL_NODE_FLAG, CAMP_FLAG, HQ_FLAG,
    SIDE_ROWS, FRONT_ROW, BACK_ROWS,
    idx, rowOf, colOf, cellName, isCamp, isHQ, other, sideSquares,
    generateSetup, assignIds, createGame, publicView,
    movesFrom, allMoves, randomMove, applyMove, fight, chooseAiMove, routePath,
  };
})();
