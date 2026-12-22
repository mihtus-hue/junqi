// 军棋 · Цзюньци — онлайн-клиент.
// Сервер присылает срез (snap): свои фигуры целиком, чужие — закрытыми.
// Клиент ничего не решает сам: он показывает срез и отправляет намерения.

import { QI } from './engine.js';
import { GLYPHS } from './glyphs.js';

const TYPE = QI.TYPE;
const G = GLYPHS(TYPE);
const { L, getLang, setLang } = window.I18N;
window.I18N.initLang();

const typeName = t => window.I18N.typeName(t, TYPE[t] ? TYPE[t].name : t);

// Версия протокола: должна совпадать с сервером, иначе просим обновить страницу.
const PROTOCOL = 5;

const $ = id => document.getElementById(id);
const el = {
  game: $('gameScreen'), lobby: $('lobby'), board: $('board'), cells: $('cells'), lines: $('lines'),
  status: $('status'), turnDot: $('turnDot'), pills: $('pills'), hint: $('hint'), onlineMode: $('onlineMode'),
  log: $('log'), legend: $('legend'), roomPill: $('roomPill'), roomLink: $('roomLink'),
  name: $('name'), code: $('code'), mode: $('mode'), lobbyErr: $('lobbyErr'),
  btnCreate: $('btn-create'), btnJoin: $('btn-join'), btnResign: $('btn-resign'), btnRematch: $('btn-rematch'),
  btnNewRoom: $('btn-newroom'), btnCopy: $('btn-copy'), btnAgain: $('btn-again'), btnOverNew: $('btn-over-new'),
  btnReload: $('btn-reload'), conn: $('connOverlay'), over: $('overOverlay'),
  langSel: $('langSel'), btnQr: $('btn-qr'), qrOverlay: $('qrOverlay'), qrCanvas: $('qrCanvas'),
  qrLink: $('qrLink'), btnQrClose: $('btn-qr-close'),
  notation: $('notation'),
  boardViewBar: $('boardViewBar'), boardViewNote: $('boardViewNote'), btnBoardView: $('btn-board-view'),
  connTitle: $('connTitle'), connText: $('connText'),
  overTitle: $('overTitle'), overText: $('overText'), toast: $('toast'),
  resumeCard: $('resumeCard'), btnResume: $('btn-resume'), resumeCode: $('resumeCode'),
};

const S = {
  ws: null, open: false, snap: null,
  code: null, token: null, you: null,
  sel: null, moves: [], pending: false,
  retry: 0, reconnectTimer: null, autoJoin: null, toastTimer: null, fatal: false,
  notation: 'numeric', boardView: 'own', theme: 'dark',
};

const HUB_ORIGIN = 'https://funboard.site/';
function updateBrandHome() {
  const url = new URL(HUB_ORIGIN);
  const current = getLang();
  url.searchParams.set('lang', current === 'zh' ? 'zh-CN' : current);
  url.searchParams.set('theme', S.theme);
  const label = current === 'zh' ? '桌游馆' : current === 'en' ? 'Game Shelf' : 'Игротека';
  for (const a of document.querySelectorAll('#brand-home, #brand-home-lobby')) {
    a.href = url.href;
    a.setAttribute('aria-label', label);
  }
}
function applyTheme(theme) {
  if (theme !== 'light' && theme !== 'dark') return;
  S.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#ece1cb' : '#0b1310');
  try { localStorage.setItem('junqi.theme', theme); } catch { /* приватный режим */ }
  updateBrandHome();
}
try {
  const q = new URLSearchParams(location.search).get('theme');
  const saved = localStorage.getItem('junqi.theme');
  if (q === 'light' || q === 'dark') applyTheme(q);
  else if (saved === 'light' || saved === 'dark') applyTheme(saved);
} catch { /* приватный режим */ }
updateBrandHome();

const sideWord = s => (s === 'red' ? L('красные', 'red', '红方') : L('синие', 'blue', '蓝方'));
const sideNoun = s => (s === 'red' ? L('Красные', 'Red', '红方') : L('Синие', 'Blue', '蓝方'));

const NOTATIONS = ['numeric', 'graphic', 'chinese'];
function applyNotation(value) {
  S.notation = NOTATIONS.includes(value) ? value : 'numeric';
  if (el.notation) el.notation.value = S.notation;
  try { localStorage.setItem('junqi.notation', S.notation); } catch { /* приватный режим */ }
}

/* ---------- мелкие помощники ---------- */
function store(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, val);
  } catch { /* приватный режим */ }
  return null;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toast(text) {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
}

function setHint(text) { el.hint.textContent = text || ''; }

/* ---------- соединение ---------- */
function connect() {
  clearTimeout(S.reconnectTimer);
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try { ws = new WebSocket(`${proto}//${location.host}/ws`); } catch { schedule(); return; }
  S.ws = ws;

  ws.onopen = () => {
    if (S.ws !== ws) return;
    S.open = true;
    S.retry = 0;
    el.conn.classList.remove('show');
    lobbyButtons(true);
    send({ t: 'hello', v: PROTOCOL });
    if (S.code && S.token) {
      send({ t: 'join', code: S.code, token: S.token, name: playerName() });
    } else if (S.autoJoin) {
      send({ t: 'join', code: S.autoJoin, name: playerName() });
    }
  };

  ws.onmessage = ev => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handle(msg);
  };

  ws.onclose = () => {
    if (S.ws !== ws) return;
    S.open = false;
    lobbyButtons(false);
    if (S.code && S.token) el.conn.classList.add('show');
    if (!S.fatal) schedule();
  };

  ws.onerror = () => { /* закроется сам */ };
}

function showFatal(title, text) {
  S.fatal = true;
  S.open = false;
  clearTimeout(S.reconnectTimer);
  el.connTitle.textContent = title;
  el.connText.textContent = text;
  el.conn.classList.add('show');
}

function schedule() {
  clearTimeout(S.reconnectTimer);
  const delay = Math.min(5000, 350 * Math.pow(1.55, S.retry++));
  S.reconnectTimer = setTimeout(connect, delay);
}

function send(obj) {
  if (S.ws && S.open) { S.ws.send(JSON.stringify(obj)); return true; }
  return false;
}

function playerName() {
  const fallback = L('Игрок', 'Player');
  return (el.name.value || store('junqi.name') || fallback).trim().slice(0, 16) || fallback;
}

/* ---------- сообщения сервера ---------- */
function handle(msg) {
  if (msg.t === 'hello') {
    if (Number(msg.v) !== PROTOCOL) {
      showFatal(L('Версия игры устарела', 'Game version is outdated'),
        L('Сервер обновлён до новой версии. Перезагрузите страницу, чтобы продолжить.',
          'The server has been updated. Reload the page to continue.'));
    }
    return;
  }
  if (msg.t === 'server') {
    toast(msg.message || L('Сервер перезапускается', 'The server is restarting'));
    return;
  }
  if (msg.t === 'room') {
    S.code = msg.code;
    S.token = msg.token;
    S.you = msg.side;
    S.autoJoin = null;
    S.pending = false;
    store('junqi.name', playerName());
    store('junqi.token.' + msg.code, msg.token);
    store('junqi.lastRoom', msg.code);
    showGame();
    if (msg.reconnected) toast(L('Вы вернулись в партию', 'You are back in the game'));
    return;
  }
  if (msg.t === 'snap') {
    if (msg.status === 'expired') {
      expiredToLobby();
      return;
    }
    if (msg.status === 'playing' || msg.status === 'waiting') {
      store('junqi.lastRoom', msg.code);
    } else if (msg.status === 'over' && store('junqi.lastRoom') === msg.code) {
      store('junqi.lastRoom', '');
    }
    S.snap = msg;
    S.you = msg.you;
    S.pending = false;
    el.conn.classList.remove('show');
    render();
    return;
  }
  if (msg.t === 'error') {
    S.pending = false;
    if (msg.code === 'outdated') {
      showFatal(L('Версия игры устарела', 'Game version is outdated'),
        msg.message || L('Перезагрузите страницу, чтобы продолжить.', 'Reload the page to continue.'));
      return;
    }
    if (!S.code || msg.code === 'no-room' || msg.code === 'full') {
      // комнаты больше нет или она занята — возвращаемся в лобби
      if (S.code) {
        store('junqi.token.' + S.code, '');
        if (store('junqi.lastRoom') === S.code) store('junqi.lastRoom', '');
      }
      S.code = null;
      S.token = null;
      S.snap = null;
      S.sel = null;
      S.moves = [];
      showLobby();
      el.lobbyErr.textContent = msg.message || L('Ошибка', 'Error');
      return;
    }
    toast(msg.message || L('Ошибка', 'Error'));
    render();
  }
}

/* ---------- экраны ---------- */
function showGame() {
  el.lobby.style.display = 'none';
  el.game.classList.remove('hidden');
  el.roomPill.textContent = 'комната ' + S.code;
  el.roomLink.value = `${location.origin}/?room=${S.code}`;
}

function showLobby() {
  el.game.classList.add('hidden');
  el.lobby.style.display = '';
  el.over.classList.remove('show');
  el.conn.classList.remove('show');
  el.lobbyErr.textContent = '';
  el.name.value = store('junqi.name') || '';
  updateResumeCard();
}

function updateResumeCard() {
  if (!el.resumeCard) return;
  const code = store('junqi.lastRoom') || '';
  const token = code ? store('junqi.token.' + code) : '';
  const has = /^[A-Z0-9]{6}$/.test(code) && !!token;
  el.resumeCard.hidden = !has;
  if (el.resumeCode) el.resumeCode.textContent = has ? ' · ' + code : '';
}

function lobbyButtons(on) {
  el.btnCreate.disabled = !on;
  el.btnJoin.disabled = !on;
}

/* ---------- доска ---------- */
// Синий по умолчанию видит доску развёрнутой на 180°; красный — как раньше.
function boardFlipped() {
  return S.boardView === 'own' && S.you === 'blue';
}

function boardXY(i) {
  let x = (QI.colOf(i) - 0.5) * 100;
  let y = (QI.rowOf(i) - 0.5) * (800 / 12);
  if (boardFlipped()) { x = 500 - x; y = 800 - y; }
  return { x, y };
}

function drawLines() {
  let roads = '', rails = '';
  for (const [a, b, isRail] of QI.EDGES) {
    const p = boardXY(a), q = boardXY(b);
    const seg = `x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}"`;
    if (isRail) rails += `<line class="rail" ${seg}/><line class="rail-gap" ${seg}/>`;
    else roads += `<line class="road" ${seg}/>`;
  }
  const pt = (x, y) => boardFlipped() ? { x: 500 - x, y: 800 - y } : { x, y };
  const passes = [[100, 400, 200, 400], [300, 400, 400, 400]].map(([x1, y1, x2, y2]) => {
    const p = pt(x1, y1), q = pt(x2, y2);
    return `<line class="pass" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}"/>`;
  }).join('');
  el.lines.innerHTML = roads + rails + passes;
}

function renderCoords() {
  const letters = ['A', 'B', 'C', 'D', 'E'];
  const numbers = Array.from({ length: 12 }, (_, i) => String(i + 1));
  if (boardFlipped()) { letters.reverse(); numbers.reverse(); }
  const fill = (id, items) => {
    const n = document.getElementById(id);
    if (n) n.innerHTML = items.map(v => `<span>${v}</span>`).join('');
  };
  fill('coordsTop', letters);
  fill('coordsBottom', letters);
  fill('coordsLeft', numbers);
  fill('coordsRight', numbers);
}

function setUnit() {
  const w = el.board.clientWidth;
  if (w) el.board.style.setProperty('--u', (w / 100).toFixed(3) + 'px');
}

// Доска подстраивается под доступную высоту: статус и основные кнопки
// должны оставаться на экране вместе с ней.
function fitBoard() {
  const b = el.board;
  if (!b) return;
  const shell = b.closest('.board-shell');
  const overheadW = shell ? shell.offsetWidth - b.offsetWidth : 0;
  const overheadH = shell ? shell.offsetHeight - b.offsetHeight : 0;
  const portrait = matchMedia('(max-width:860px) and (orientation:portrait)').matches;
  const landscape = matchMedia('(max-width:1100px) and (orientation:landscape)').matches;
  if (!portrait && !landscape) {
    b.style.removeProperty('width');
    b.style.removeProperty('height');
    setUnit();
    return;
  }
  const h = sel => {
    const n = document.querySelector(sel);
    return n ? n.getBoundingClientRect().height : 0;
  };
  const top = (shell || b).getBoundingClientRect().top + (window.scrollY || 0);
  const vars = getComputedStyle(document.querySelector('.app'));
  const minW = parseFloat(vars.getPropertyValue('--board-min')) || 200;
  if (portrait) {
    const reserve = h('#hint') + 6 + 8 + h('.status-card') + 8 + h('.card.controls .btns') + 6 + 16;
    const avail = window.innerHeight - top - reserve;
    const host = (shell && shell.parentElement) || b.parentElement;
    const maxW = host.clientWidth - overheadW;
    const width = Math.max(minW, Math.min(maxW, ((avail - overheadH) * 5) / 8));
    b.style.width = Math.round(width) + 'px';
    b.style.height = Math.round((width * 8) / 5) + 'px';
  } else {
    const avail = window.innerHeight - top - 6;
    const maxW = window.innerWidth - 380 - 10 - 20 - overheadW;
    const height = Math.max(300, Math.min(avail - overheadH, (maxW * 8) / 5));
    b.style.width = Math.round((height * 5) / 8) + 'px';
    b.style.height = Math.round(height) + 'px';
  }
  setUnit();
}

function pieceNode(p) {
  const div = document.createElement('div');
  const mine = p.side === S.you;
  if (!p.type) {
    div.className = 'piece back ' + p.side + '-tint';
    div.innerHTML = `<span class="back-mark">${G.BACK}</span>`;
    div.title = L((p.side === 'red' ? 'Красная' : 'Синяя') + ' фигура — закрыта',
      (p.side === 'red' ? 'Red' : 'Blue') + ' piece — hidden');
    return div;
  }
  div.className = 'piece ' + p.side + (mine ? '' : ' revealed');
  div.innerHTML = G.pieceFace(p.type, S.notation);
  div.title = typeName(p.type) + (mine ? L(' · ваша фигура', ' · your piece') : L(' · вскрыта', ' · revealed'));
  return div;
}

function makeCell(i) {
  const snap = S.snap;
  const d = document.createElement('div');
  d.className = 'cell';
  d.dataset.i = i;
  if (QI.isCamp(i)) d.classList.add('camp');
  if (QI.isHQ(i)) d.classList.add('hq');
  if (S.sel === i) d.classList.add('sel');
  if (snap.last) {
    if (snap.last.from === i) d.classList.add('last-from');
    if (snap.last.to === i) d.classList.add('last-to');
  }

  const p = snap.view.pieces[i];
  if (!p && QI.isHQ(i)) {
    const lab = document.createElement('span');
    lab.className = 'hq-label';
    lab.textContent = L('ставка', 'HQ');
    d.appendChild(lab);
  }
  if (p) d.appendChild(pieceNode(p));

  const mv = S.moves.find(m => m.to === i);
  if (mv) {
    const mark = document.createElement('div');
    mark.className = mv.capture ? 'ring' : 'dot';
    d.appendChild(mark);
  }

  d.addEventListener('click', () => onCell(i));
  d.tabIndex = 0;
  d.setAttribute('role', 'button');
  const view = snap.view.pieces[i];
  const vt = view ? view.type : null;
  const what = view
    ? (vt ? typeName(vt) : L('закрытая фигура', 'hidden piece', '暗子'))
    : (QI.isHQ(i) ? L('ставка', 'HQ', '大本营') : '');
  d.setAttribute('aria-label', (what ? what + ', ' : '') + QI.cellName(i));
  d.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
      ev.preventDefault();
      onCell(i);
    }
  });
  return d;
}

function renderBoard() {
  const frag = document.createDocumentFragment();
  for (let pos = 0; pos < QI.N; pos++) {
    const i = boardFlipped() ? QI.N - 1 - pos : pos;
    frag.appendChild(makeCell(i));
  }
  el.cells.replaceChildren(frag);
}

function renderBoardViewBar() {
  const show = S.you === 'blue' && !!S.snap;
  el.boardViewBar.hidden = !show;
  if (!show) return;
  const flipped = boardFlipped();
  el.boardViewNote.hidden = !flipped;
  el.boardViewNote.textContent = flipped
    ? L('Доска развёрнута на 180° · ваши фигуры внизу',
      'Board rotated 180° · your pieces are at the bottom',
      '棋盘已旋转 180° · 你的棋子在下方')
    : '';
  el.btnBoardView.textContent = flipped
    ? L('Красные внизу', 'Red at the bottom', '红方在下方')
    : L('Мои фигуры снизу', 'My pieces at the bottom', '我的棋子在下方');
}

function setBoardView(mode) {
  S.boardView = mode === 'fixed' ? 'fixed' : 'own';
  store('junqi.boardView', S.boardView);
  S.sel = null;
  S.moves = [];
  setHint('');
  if (S.snap) render();
}

/* ---------- панель ---------- */
const REASON = {
  flag: () => L('флаг захвачен', 'flag captured'),
  stuck: () => L('у соперника не осталось ходов', 'the opponent has no moves left'),
  resign: () => L('соперник сдался', 'the opponent resigned'),
  abandon: () => L('соперник не вернулся', 'the opponent did not return'),
};

function renderStatus() {
  const snap = S.snap;
  const opp = snap.opponent;

  let text, dot = 'gold';
  if (snap.status === 'waiting') text = L('Ждём второго игрока', 'Waiting for the second player');
  else if (snap.status === 'over') text = snap.winner === snap.you ? L('Победа', 'Victory') : L('Поражение', 'Defeat');
  else {
    const mine = snap.view.turn === snap.you;
    const offline = !!opp && !opp.connected;
    if (mine) text = offline
      ? L('Ваш ход · соперник не в сети', 'Your move · opponent offline', '轮到你 · 对手不在线')
      : L('Ваш ход', 'Your move');
    else text = offline
      ? L('Ждём соперника', 'Waiting for the opponent', '等待对手')
      : L('Ход соперника', "Opponent's move");
    dot = snap.view.turn;
  }
  el.turnDot.className = 'tdot ' + dot;
  el.status.textContent = S.pending ? text + L(' · отправлено…', ' · sent…') : text;

  let pills = `<span class="pill you">${L(`вы — ${sideWord(snap.you)}`, `you are ${sideWord(snap.you)}`)}</span>`;
  if (opp) pills += `<span class="pill ${opp.connected ? 'online' : 'offline'}">${esc(opp.name)} · ${sideWord(opp.side)}</span>`;
  else pills += `<span class="pill">${L('соперника нет', 'no opponent')}</span>`;
  el.pills.innerHTML = pills;

  el.btnResign.hidden = snap.status !== 'playing';
  el.btnRematch.hidden = snap.status !== 'over';
  el.btnRematch.disabled = snap.status === 'over' && !!snap.rematch[snap.you];
  el.btnRematch.textContent = snap.rematch[snap.you] ? L('Ждём соперника…', 'Waiting for the opponent…') : L('Реванш', 'Rematch');
  el.btnNewRoom.hidden = false;
}

function updateOnlineMode() {
  if (!el.onlineMode) return;
  const mode = (S.snap && S.snap.visibility) || 'referee';
  if (mode === 'open') {
    el.onlineMode.textContent = L('сетевая партия · открытая', 'online game · open', '联网对局 · 明棋');
  } else if (mode === 'hidden') {
    el.onlineMode.textContent = L('сетевая партия · полуоткрытая', 'online game · semi-open', '联网对局 · 暗棋（阵亡亮子）');
  } else {
    el.onlineMode.textContent = L('сетевая партия · закрытая', 'online game · closed', '联网对局 · 暗棋');
  }
}

function renderLog() {
  const log = S.snap.log || [];
  el.log.innerHTML = log.slice(-60).map(e => `<div class="e ${esc(e.cls || 'move')}">${esc(e.text)}</div>`).join('')
    || `<div class="e info">${L('Ждём начала партии…', 'Waiting for the game to start…')}</div>`;
  el.log.scrollTop = 0;
}

let legendBuilt = false;
function renderLegend() {
  if (!legendBuilt) {
    const rows = QI.ORDER.map(t => {
      const m = TYPE[t];
      const sign = m.sym
        ? `<span class="lsym">${G.SYMBOL[m.sym]}</span>`
        : `<span class="lins">${G.insigniaSVG(t)}</span>`;
      return `<tr><td class="sign">${sign}</td><td class="v">${m.v || '—'}</td><td class="name">${typeName(t)}</td></tr>`;
    }).join('');
    el.legend.innerHTML = '<table><thead><tr><th>' + L('Знак', 'Sign') + '</th><th>' + L('№', 'No.') + '</th><th>'
      + L('Звание', 'Rank') + '</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table>';
    legendBuilt = true;
  }
}

function renderOver() {
  const snap = S.snap;
  if (snap.status !== 'over') { el.over.classList.remove('show'); return; }
  const win = snap.winner === snap.you;
  el.overTitle.textContent = win ? L('Победа!', 'You win!') : L('Поражение', 'You lose');
  const reasonText = REASON[snap.reason] ? REASON[snap.reason]() : (snap.reason || '');
  el.overText.textContent = (win ? L('Ваша сторона победила', 'Your side won') : L('Соперник победил', 'The opponent won'))
    + ' — ' + reasonText + '.';
  el.btnAgain.hidden = !snap.opponent || !snap.opponent.connected;
  el.btnAgain.disabled = !!snap.rematch[snap.you];
  el.btnAgain.textContent = snap.rematch[snap.you] ? L('Ждём соперника…', 'Waiting for the opponent…') : L('Реванш', 'Rematch');
  el.over.classList.add('show');
}

function render() {
  if (!S.snap) return;
  drawLines();
  renderCoords();
  renderBoard();
  renderStatus();
  renderLog();
  renderLegend();
  renderOver();
  renderBoardViewBar();
  updateOnlineMode();
  fitBoard();
}

/* ---------- ходы ---------- */
function select(i) {
  const snap = S.snap;
  S.sel = i;
  S.moves = QI.movesFrom(snap.view, i);
  const p = snap.view.pieces[i];
  if (!S.moves.length) {
    setHint(p.type === 'dilei' || p.type === 'junqi' ? L('Эта фигура не двигается', 'This piece does not move')
      : QI.isHQ(i) ? L('Из ставки фигура не ходит', 'A piece in the HQ does not move')
        : L('У этой фигуры нет доступных ходов', 'This piece has no moves'));
  } else {
    setHint(L(`${typeName(p.type)} (${TYPE[p.type].v}) · доступно ходов: ${S.moves.length}`,
      `${typeName(p.type)} (${TYPE[p.type].v}) · moves available: ${S.moves.length}`));
  }
  renderBoard();
}

function onCell(i) {
  const snap = S.snap;
  if (!snap || snap.status !== 'playing' || S.pending) return;
  if (snap.view.turn !== snap.you) { setHint(L('Сейчас ход соперника', "It is the opponent's move")); return; }

  const p = snap.view.pieces[i];

  if (S.sel !== null) {
    const mv = S.moves.find(m => m.to === i);
    if (mv) {
      if (send({ t: 'move', from: S.sel, to: i, seq: snap.seq })) {
        S.pending = true;
        S.sel = null;
        S.moves = [];
        setHint('');
        renderStatus();
      }
      return;
    }
    if (p && p.side === snap.you) { select(i); return; }
    S.sel = null;
    S.moves = [];
    setHint('');
    renderBoard();
    return;
  }

  if (p && p.side === snap.you) select(i);
  else if (p) setHint(L('Это фигура соперника', "That is the opponent's piece"));
}

/* ---------- кнопки ---------- */
el.btnCreate.addEventListener('click', () => {
  el.lobbyErr.textContent = '';
  store('junqi.name', playerName());
  if (!send({ t: 'create', name: playerName(), mode: el.mode ? el.mode.value : 'referee' })) el.lobbyErr.textContent = L('Нет связи с сервером, подождите…', 'No connection to the server, please wait…');
});

el.btnJoin.addEventListener('click', () => {
  const code = (el.code.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (code.length !== 6) { el.lobbyErr.textContent = L('Код комнаты — 6 символов', 'The room code has 6 characters'); return; }
  el.lobbyErr.textContent = '';
  store('junqi.name', playerName());
  if (!send({ t: 'join', code, name: playerName() })) el.lobbyErr.textContent = L('Нет связи с сервером, подождите…', 'No connection to the server, please wait…');
});

el.code.addEventListener('keydown', e => { if (e.key === 'Enter') el.btnJoin.click(); });
el.name.addEventListener('change', () => store('junqi.name', playerName()));

el.btnResign.addEventListener('click', () => {
  if (S.snap && S.snap.status === 'playing'
    && confirm(L('Сдаться? Партия закончится вашим поражением.', 'Resign? The game will end with your loss.'))) {
    send({ t: 'resign' });
  }
});

el.btnRematch.addEventListener('click', () => send({ t: 'rematch' }));
el.btnAgain.addEventListener('click', () => send({ t: 'rematch' }));

function leaveToLobby() {
  const code = S.code;
  if (code) {
    store('junqi.token.' + code, '');
    if (store('junqi.lastRoom') === code) store('junqi.lastRoom', '');
  }
  send({ t: 'leave' });
  S.code = null;
  S.token = null;
  S.snap = null;
  S.sel = null;
  S.moves = [];
  S.pending = false;
  S.autoJoin = null;
  showLobby();
}

// «В лобби» во время идущей партии — не сдача: место за столом и токен остаются,
// а в лобби появляется карточка «Продолжить партию».
function backToLobbyKeepSeat() {
  if (S.code) store('junqi.lastRoom', S.code);
  send({ t: 'leave' });
  S.code = null;
  S.token = null;
  S.snap = null;
  S.you = null;
  S.sel = null;
  S.moves = [];
  S.pending = false;
  S.autoJoin = null;
  showLobby();
}

function resumeLastRoom() {
  const code = store('junqi.lastRoom') || '';
  const token = code ? store('junqi.token.' + code) : '';
  if (!/^[A-Z0-9]{6}$/.test(code) || !token) { updateResumeCard(); return; }
  S.code = code;
  S.token = token;
  S.you = null;
  S.snap = null;
  S.sel = null;
  S.moves = [];
  S.pending = false;
  S.autoJoin = null;
  showGame();
  el.conn.classList.add('show');
  if (S.open) send({ t: 'join', code, token, name: playerName() });
  else { S.retry = 0; connect(); }
}

function expiredToLobby() {
  const code = S.code;
  if (code) {
    store('junqi.token.' + code, '');
    if (store('junqi.lastRoom') === code) store('junqi.lastRoom', '');
  }
  S.code = null;
  S.token = null;
  S.snap = null;
  S.you = null;
  S.sel = null;
  S.moves = [];
  S.pending = false;
  S.autoJoin = null;
  showLobby();
  el.lobbyErr.textContent = L('Срок комнаты истёк — начните новую партию',
    'The room has expired — start a new game', '房间已过期——请开始新对局');
}

el.btnNewRoom.addEventListener('click', () => {
  if (S.snap && S.snap.status === 'playing') backToLobbyKeepSeat();
  else leaveToLobby();
});
el.btnOverNew.addEventListener('click', leaveToLobby);
if (el.btnResume) el.btnResume.addEventListener('click', resumeLastRoom);
el.btnReload.addEventListener('click', () => location.reload());

el.btnCopy.addEventListener('click', async () => {
  const link = el.roomLink.value;
  try {
    await navigator.clipboard.writeText(link);
    toast(L('Ссылка скопирована', 'Link copied'));
  } catch {
    el.roomLink.select();
    toast(L('Скопируйте ссылку вручную', 'Copy the link manually'));
  }
});

/* ---------- QR-код приглашения ---------- */
function drawQr(link) {
  if (!window.QR || !el.qrCanvas) return false;
  const qr = window.QR.encode(link);
  const ctx = el.qrCanvas.getContext('2d');
  const canvasSize = el.qrCanvas.width;
  const module = Math.max(1, Math.floor(canvasSize / (qr.size + 8)));
  const offset = Math.floor((canvasSize - qr.size * module) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasSize, canvasSize);
  ctx.fillStyle = '#0e1218';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.get(x, y)) ctx.fillRect(offset + x * module, offset + y * module, module, module);
    }
  }
  return true;
}

el.btnQr.addEventListener('click', () => {
  const link = el.roomLink.value || (S.code ? location.origin + location.pathname + '?room=' + S.code : '');
  if (!link) return;
  if (!drawQr(link)) { toast(L('QR-код недоступен', 'QR code is unavailable')); return; }
  el.qrLink.textContent = link;
  el.qrOverlay.classList.add('show');
});

el.btnQrClose.addEventListener('click', () => el.qrOverlay.classList.remove('show'));

/* ---------- язык ---------- */
function updateLangSelect() {
  el.langSel.value = getLang();
}

el.langSel.addEventListener('change', () => {
  setLang(el.langSel.value);
  updateLangSelect();
  updateBrandHome();
  legendBuilt = false;
  renderLegend();
  if (S.snap) { render(); renderOver(); }
});

el.notation.addEventListener('change', () => {
  applyNotation(el.notation.value);
  if (S.snap) render();
});

el.btnBoardView.addEventListener('click', () => {
  setBoardView(boardFlipped() ? 'fixed' : 'own');
});

const fitSoon = () => {
  requestAnimationFrame(() => { fitBoard(); setUnit(); });
  setTimeout(() => { fitBoard(); setUnit(); }, 80);
};
window.addEventListener('resize', fitSoon);
window.addEventListener('orientationchange', fitSoon);
if (window.ResizeObserver) new ResizeObserver(setUnit).observe(el.board);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !S.open) {
    S.retry = 0;
    connect();
  }
});

/* ---------- старт ---------- */
function boot() {
  S.boardView = store('junqi.boardView') === 'fixed' ? 'fixed' : 'own';
  drawLines();
  renderCoords();
  setUnit();
  updateLangSelect();
  el.name.value = store('junqi.name') || '';
  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (room.length === 6) {
    el.code.value = room;
    const savedToken = store('junqi.token.' + room);
    if (savedToken) {
      // возврат в ту же комнату после перезагрузки
      S.code = room;
      S.token = savedToken;
      S.you = null;
      el.lobby.style.display = 'none';
      el.game.classList.remove('hidden');
      el.conn.classList.add('show');
    } else {
      S.autoJoin = room;
    }
  }
  updateResumeCard();
  lobbyButtons(false);
  connect();
}

boot();
