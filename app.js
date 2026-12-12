// 军棋 · Цзюньци — онлайн-клиент.
// Сервер присылает срез (snap): свои фигуры целиком, чужие — закрытыми.
// Клиент ничего не решает сам: он показывает срез и отправляет намерения.

import { QI } from './engine.js';
import { GLYPHS } from './glyphs.js';

const TYPE = QI.TYPE;
const G = GLYPHS(TYPE);

// Версия протокола: должна совпадать с сервером, иначе просим обновить страницу.
const PROTOCOL = 3;

const $ = id => document.getElementById(id);
const el = {
  game: $('gameScreen'), lobby: $('lobby'), board: $('board'), cells: $('cells'), lines: $('lines'),
  status: $('status'), turnDot: $('turnDot'), pills: $('pills'), timer: $('timer'), hint: $('hint'),
  log: $('log'), legend: $('legend'), roomPill: $('roomPill'), roomLink: $('roomLink'),
  name: $('name'), code: $('code'), lobbyErr: $('lobbyErr'),
  btnCreate: $('btn-create'), btnJoin: $('btn-join'), btnResign: $('btn-resign'), btnRematch: $('btn-rematch'),
  btnNewRoom: $('btn-newroom'), btnCopy: $('btn-copy'), btnAgain: $('btn-again'), btnOverNew: $('btn-over-new'),
  btnReload: $('btn-reload'), conn: $('connOverlay'), over: $('overOverlay'),
  connTitle: $('connTitle'), connText: $('connText'),
  overTitle: $('overTitle'), overText: $('overText'), toast: $('toast'),
};

const S = {
  ws: null, open: false, snap: null,
  code: null, token: null, you: null,
  sel: null, moves: [], pending: false,
  retry: 0, reconnectTimer: null, autoJoin: null, toastTimer: null, fatal: false,
};

const SIDE = { red: 'красные', blue: 'синие' };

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
  return (el.name.value || store('junqi.name') || 'Игрок').trim().slice(0, 16) || 'Игрок';
}

/* ---------- сообщения сервера ---------- */
function handle(msg) {
  if (msg.t === 'hello') {
    if (Number(msg.v) !== PROTOCOL) {
      showFatal('Версия игры устарела', 'Сервер обновлён до новой версии. Перезагрузите страницу, чтобы продолжить.');
    }
    return;
  }
  if (msg.t === 'server') {
    toast(msg.message || 'Сервер перезапускается');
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
    showGame();
    if (msg.reconnected) toast('Вы вернулись в партию');
    return;
  }
  if (msg.t === 'snap') {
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
      showFatal('Версия игры устарела', msg.message || 'Перезагрузите страницу, чтобы продолжить.');
      return;
    }
    if (!S.code || msg.code === 'no-room' || msg.code === 'full') {
      // комнаты больше нет или она занята — возвращаемся в лобби
      if (S.code) store('junqi.token.' + S.code, '');
      S.code = null;
      S.token = null;
      S.snap = null;
      S.sel = null;
      S.moves = [];
      showLobby();
      el.lobbyErr.textContent = msg.message || 'Ошибка';
      return;
    }
    toast(msg.message || 'Ошибка');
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
}

function lobbyButtons(on) {
  el.btnCreate.disabled = !on;
  el.btnJoin.disabled = !on;
}

/* ---------- доска ---------- */
function drawLines() {
  const cx = c => (c - 0.5) * 100;
  const cy = r => (r - 0.5) * 100;
  let roads = '', rails = '';
  for (const [a, b, isRail] of QI.EDGES) {
    const seg = `x1="${cx(QI.colOf(a))}" y1="${cy(QI.rowOf(a))}" x2="${cx(QI.colOf(b))}" y2="${cy(QI.rowOf(b))}"`;
    if (isRail) rails += `<line class="rail" ${seg}/><line class="rail-gap" ${seg}/>`;
    else roads += `<line class="road" ${seg}/>`;
  }
  const passes = '<line class="pass" x1="100" y1="600" x2="200" y2="600"/>'
    + '<line class="pass" x1="300" y1="600" x2="400" y2="600"/>';
  el.lines.innerHTML = roads + rails + passes;
}

function setUnit() {
  const w = el.board.clientWidth;
  if (w) el.board.style.setProperty('--u', (w / 100).toFixed(3) + 'px');
}

function pieceNode(p) {
  const div = document.createElement('div');
  const mine = p.side === S.you;
  if (!p.type) {
    div.className = 'piece back ' + p.side + '-tint';
    div.innerHTML = `<span class="back-mark">${G.BACK}</span>`;
    div.title = (p.side === 'red' ? 'Красная' : 'Синяя') + ' фигура — закрыта';
    return div;
  }
  div.className = 'piece ' + p.side + (mine ? '' : ' revealed');
  div.innerHTML = G.pieceFace(p.type);
  div.title = TYPE[p.type].name + (mine ? ' · ваша фигура' : ' · вскрыта');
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
    lab.textContent = 'ставка';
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
  return d;
}

function renderBoard() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < QI.N; i++) frag.appendChild(makeCell(i));
  el.cells.replaceChildren(frag);
}

/* ---------- панель ---------- */
const REASON = {
  flag: 'флаг захвачен',
  stuck: 'у соперника не осталось ходов',
  resign: 'соперник сдался',
  abandon: 'соперник не вернулся',
};

function renderStatus() {
  const snap = S.snap;
  const opp = snap.opponent;

  let text, dot = 'gold';
  if (snap.status === 'waiting') text = 'Ждём второго игрока';
  else if (snap.status === 'over') text = snap.winner === snap.you ? 'Победа' : 'Поражение';
  else {
    const mine = snap.view.turn === snap.you;
    text = mine ? 'Ваш ход' : 'Ход соперника';
    dot = snap.view.turn;
  }
  el.turnDot.className = 'tdot ' + dot;
  el.status.textContent = S.pending ? text + ' · отправлено…' : text;

  let pills = `<span class="pill you">вы — ${SIDE[snap.you]}</span>`;
  if (opp) pills += `<span class="pill ${opp.connected ? 'online' : 'offline'}">${esc(opp.name)} · ${SIDE[opp.side]}</span>`;
  else pills += '<span class="pill">соперника нет</span>';
  el.pills.innerHTML = pills;

  el.btnResign.hidden = snap.status !== 'playing';
  el.btnRematch.hidden = snap.status !== 'over';
  el.btnRematch.disabled = snap.status === 'over' && !!snap.rematch[snap.you];
  el.btnRematch.textContent = snap.rematch[snap.you] ? 'Ждём соперника…' : 'Реванш';
  el.btnNewRoom.hidden = false;
}

function renderLog() {
  const log = S.snap.log || [];
  el.log.innerHTML = log.slice(-60).map(e => `<div class="e ${esc(e.cls || 'move')}">${esc(e.text)}</div>`).join('')
    || '<div class="e info">Ждём начала партии…</div>';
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
      return `<tr><td class="sign">${sign}</td><td class="v">${m.v || '—'}</td><td class="name">${m.name}</td></tr>`;
    }).join('');
    el.legend.innerHTML = '<table><thead><tr><th>Знак</th><th>№</th><th>Звание</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table>';
    legendBuilt = true;
  }
}

function renderOver() {
  const snap = S.snap;
  if (snap.status !== 'over') { el.over.classList.remove('show'); return; }
  const win = snap.winner === snap.you;
  el.overTitle.textContent = win ? 'Победа!' : 'Поражение';
  el.overText.textContent = (win ? 'Ваша сторона победила' : 'Соперник победил')
    + ' — ' + (REASON[snap.reason] || snap.reason || '') + '.';
  el.btnAgain.hidden = !snap.opponent || !snap.opponent.connected;
  el.btnAgain.disabled = !!snap.rematch[snap.you];
  el.btnAgain.textContent = snap.rematch[snap.you] ? 'Ждём соперника…' : 'Реванш';
  el.over.classList.add('show');
}

function render() {
  if (!S.snap) return;
  renderBoard();
  renderStatus();
  renderLog();
  renderLegend();
  renderOver();
  tick();
}

/* ---------- таймер ---------- */
function tick() {
  const snap = S.snap;
  const bar = el.timer.firstElementChild;
  if (!snap || snap.status !== 'playing' || !snap.deadline) {
    el.timer.style.visibility = 'hidden';
    return;
  }
  el.timer.style.visibility = 'visible';
  const left = Math.max(0, snap.deadline - Date.now());
  bar.style.width = (Math.min(1, left / snap.moveMs) * 100).toFixed(1) + '%';
  el.timer.classList.toggle('low', left < 15000);
}

/* ---------- ходы ---------- */
function select(i) {
  const snap = S.snap;
  S.sel = i;
  S.moves = QI.movesFrom(snap.view, i);
  const p = snap.view.pieces[i];
  if (!S.moves.length) {
    setHint(p.type === 'dilei' || p.type === 'junqi' ? 'Эта фигура не двигается'
      : QI.isHQ(i) ? 'Из ставки фигура не ходит' : 'У этой фигуры нет доступных ходов');
  } else {
    setHint(`${TYPE[p.type].name} (${TYPE[p.type].v}) · доступно ходов: ${S.moves.length}`);
  }
  renderBoard();
}

function onCell(i) {
  const snap = S.snap;
  if (!snap || snap.status !== 'playing' || S.pending) return;
  if (snap.view.turn !== snap.you) { setHint('Сейчас ход соперника'); return; }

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
  else if (p) setHint('Это фигура соперника');
}

/* ---------- кнопки ---------- */
el.btnCreate.addEventListener('click', () => {
  el.lobbyErr.textContent = '';
  store('junqi.name', playerName());
  if (!send({ t: 'create', name: playerName() })) el.lobbyErr.textContent = 'Нет связи с сервером, подождите…';
});

el.btnJoin.addEventListener('click', () => {
  const code = (el.code.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (code.length !== 6) { el.lobbyErr.textContent = 'Код комнаты — 6 символов'; return; }
  el.lobbyErr.textContent = '';
  store('junqi.name', playerName());
  if (!send({ t: 'join', code, name: playerName() })) el.lobbyErr.textContent = 'Нет связи с сервером, подождите…';
});

el.code.addEventListener('keydown', e => { if (e.key === 'Enter') el.btnJoin.click(); });
el.name.addEventListener('change', () => store('junqi.name', playerName()));

el.btnResign.addEventListener('click', () => {
  if (S.snap && S.snap.status === 'playing' && confirm('Сдаться? Партия закончится вашим поражением.')) {
    send({ t: 'resign' });
  }
});

el.btnRematch.addEventListener('click', () => send({ t: 'rematch' }));
el.btnAgain.addEventListener('click', () => send({ t: 'rematch' }));

function leaveToLobby() {
  if (S.code) store('junqi.token.' + S.code, '');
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

el.btnNewRoom.addEventListener('click', leaveToLobby);
el.btnOverNew.addEventListener('click', leaveToLobby);
el.btnReload.addEventListener('click', () => location.reload());

el.btnCopy.addEventListener('click', async () => {
  const link = el.roomLink.value;
  try {
    await navigator.clipboard.writeText(link);
    toast('Ссылка скопирована');
  } catch {
    el.roomLink.select();
    toast('Скопируйте ссылку вручную');
  }
});

window.addEventListener('resize', setUnit);
if (window.ResizeObserver) new ResizeObserver(setUnit).observe(el.board);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !S.open) {
    S.retry = 0;
    connect();
  }
});

/* ---------- старт ---------- */
function boot() {
  drawLines();
  setUnit();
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
  lobbyButtons(false);
  connect();
  setInterval(tick, 250);
}

boot();
