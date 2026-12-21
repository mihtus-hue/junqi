// 军棋 · Цзюньци — сетевой сервер.
// Без внешних зависимостей: статика на node:http, WebSocket реализован здесь же.
// Сервер — арбитр: истинное состояние партии живёт только тут,
// каждому игроку уходит срез, где чужие фигуры закрыты.
//
// Запуск:  node server.js          (порт 8080 или $PORT)
// Тесты:   import { createApp } from './server.js'

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QI } from './engine.js';
import { openStore } from './store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// Версия протокола — растёт при несовместимых изменениях формата сообщений.
const PROTOCOL = 3;
const VERSION = '4.5.0';

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.html': ['app.html', 'text/html; charset=utf-8'],
  '/junqi.html': ['junqi.html', 'text/html; charset=utf-8'],
  '/hub.css': ['hub.css', 'text/css; charset=utf-8'],
  '/hub.js': ['hub.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/engine.js': ['engine.js', 'text/javascript; charset=utf-8'],
  '/glyphs.js': ['glyphs.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
  '/qr.js': ['qr.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/icons/maskable-512.png': ['icons/maskable-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['icons/apple-touch-icon.png', 'image/png'],
  '/preview.png': ['preview.png', 'image/png'],
  '/preview-light.png': ['preview-light.png', 'image/png'],
  '/hub-board-bamboo.png': ['hub-board-bamboo.png', 'image/png'],
  '/hub-board-brass.png': ['hub-board-brass.png', 'image/png'],
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REASON = {
  flag: 'флаг захвачен',
  stuck: 'у соперника не осталось ходов',
  resign: 'соперник сдался',
  abandon: 'соперник не вернулся',
};

const SIDE_RU = { red: 'Красные', blue: 'Синие' };
const colorWord = side => (side === 'red' ? 'красных' : 'синих');

const newCode = () => {
  const b = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
};
const newToken = () => crypto.randomBytes(16).toString('hex');
// имя — только текст: без управляющих символов, угловых скобок и bidi/zero-width подмен
const cleanName = n => String(n || '')
  .replace(/[\u0000-\u001f\u007f<>]/g, '')
  .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .trim().slice(0, 16) || 'Игрок';

const MAX_FRAME = 64 * 1024;          // один кадр WebSocket
const MAX_BUFFER = 128 * 1024;        // недочитанные данные соединения

/* ================= WebSocket ================= */

const acceptKey = key => crypto.createHash('sha1').update(key + WS_GUID).digest('base64');

class WsConn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.open = true;
    this.lastSeen = Date.now();
    this.onmessage = () => {};
    this.onclose = () => {};
    socket.on('data', d => this._feed(d));
    socket.on('error', () => this._close());
    socket.on('close', () => this._close());
  }

  send(obj) {
    if (this.open) this._frame(1, Buffer.from(JSON.stringify(obj)));
  }

  ping() {
    if (this.open) this._frame(9, Buffer.alloc(0));
  }

  close() {
    if (this.open) this._frame(8, Buffer.alloc(0));
    this._close();
  }

  _close() {
    if (!this.open) return;
    this.open = false;
    try { this.socket.destroy(); } catch { /* уже закрыт */ }
    this.onclose();
  }

  _frame(opcode, payload) {
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.alloc(2);
      head[1] = len;
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    head[0] = 0x80 | opcode;
    try { this.socket.write(Buffer.concat([head, payload])); } catch { this._close(); }
  }

  _feed(chunk) {
    this.lastSeen = Date.now();
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    if (this.buf.length > MAX_BUFFER) { this._close(); return; }
    for (;;) {
      const frame = this._parse();
      if (!frame) break;
      if (frame.opcode === 1) {
        let msg;
        try { msg = JSON.parse(frame.payload.toString('utf8')); } catch { continue; }
        if (msg && typeof msg === 'object') this.onmessage(msg);
      } else if (frame.opcode === 8) {
        this._close();
        return;
      } else if (frame.opcode === 9) {
        this._frame(10, frame.payload);
      } else if (frame.opcode === 10) {
        // pong — соединение живо
        this.lastSeen = Date.now();
      }
    }
  }

  _parse() {
    const b = this.buf;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    // клиент обязан маскировать кадры; фрагментацию не поддерживаем
    if (!masked || !fin || opcode === 0) { this._close(); return null; }
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < 4) return null;
      len = b.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (b.length < 10) return null;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(MAX_FRAME)) { this._close(); return null; }
      len = Number(big);
      off = 10;
    }
    if (len > MAX_FRAME) { this._close(); return null; }
    const maskLen = masked ? 4 : 0;
    if (b.length < off + maskLen + len) return null;
    let payload = b.subarray(off + maskLen, off + maskLen + len);
    payload = Buffer.from(payload);
    if (masked) {
      const mask = b.subarray(off, off + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    }
    this.buf = b.subarray(off + maskLen + len);
    return { opcode, payload };
  }
}

/* ================= игра ================= */

export function createApp(opts = {}) {
  const moveMs = opts.moveMs ?? 60000;
  const graceMs = opts.graceMs ?? 60000;
  const roomTtlMs = opts.roomTtlMs ?? 3 * 60 * 60 * 1000;
  const maxRooms = opts.maxRooms ?? 500;
  const heartbeatMs = opts.heartbeatMs ?? 25000;
  const connTimeoutMs = opts.connTimeoutMs ?? 60000;
  const trustProxy = opts.trustProxy ?? (process.env.TRUST_PROXY === '1');
  const roomsPerIp = opts.roomsPerIp ?? 10;
  const connsPerIp = opts.connsPerIp ?? 24;
  const store = opts.store || null;
  const persistRooms = !!store;

  const rooms = new Map();
  const conns = new Set();
  let closed = false;
  const ipStats = new Map();   // ip -> { conns, rooms, reset }
  const startedAt = Date.now();

  function ipOf(req) {
    if (trustProxy) {
      const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (xff) return xff;
    }
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function ipBucket(ip) {
    const now = Date.now();
    let b = ipStats.get(ip);
    if (!b) { b = { conns: 0, rooms: 0, joins: [], api: [], reset: now + 60 * 60 * 1000 }; ipStats.set(ip, b); }
    if (now > b.reset) { b.rooms = 0; b.reset = now + 60 * 60 * 1000; }
    return b;
  }

  // перебор кодов комнат: не больше 20 неудачных попыток в минуту с адреса
  function joinAllowed(bucket) {
    if (!bucket) return true;
    const now = Date.now();
    bucket.joins = (bucket.joins || []).filter(t => now - t < 60000);
    return bucket.joins.length < 20;
  }

  function joinFailed(bucket) {
    if (bucket) bucket.joins.push(Date.now());
  }

  // защита архива от перегрузки: не больше 120 запросов в минуту с адреса
  function apiAllowed(bucket) {
    if (!bucket) return true;
    const now = Date.now();
    bucket.api = (bucket.api || []).filter(t => now - t < 60000);
    if (bucket.api.length >= 120) return false;
    bucket.api.push(now);
    return true;
  }

  /* ---------- журнал комнаты ---------- */
  function log(room, text, cls) {
    room.log.push({ text, cls: cls || 'move' });
    if (room.log.length > 120) room.log.shift();
  }

  /* ---------- таймер хода ---------- */
  const anyOnline = room => ['red', 'blue'].some(s => room.players[s] && room.players[s].connected);

  function clearTimer(room) {
    if (room.moveTimer) { clearTimeout(room.moveTimer); room.moveTimer = null; }
    room.deadline = 0;
  }

  function armTimer(room) {
    if (room.moveTimer) { clearTimeout(room.moveTimer); room.moveTimer = null; }
    if (room.status !== 'playing') { room.deadline = 0; return; }
    // Пока оба офлайн (например, партия восстановлена после перезапуска), часы стоят.
    if (!anyOnline(room)) { room.deadline = 0; return; }
    room.deadline = Date.now() + moveMs;
    room.moveTimer = setTimeout(() => {
      if (room.status !== 'playing') return;
      const mv = QI.randomMove(room.state, room.state.turn);
      if (!mv) return;
      commit(room, mv, 'время вышло — сделан случайный ход');
    }, moveMs + 25);
  }

  /* ---------- вскрытие фигур ---------- */
  // Погибшая фигура открывается обоим; встреченная мина тоже становится известной.
  function revealCombat(room, ev) {
    if (!ev.defender) return;
    if (ev.result === 'both') {
      if (ev.attackerId) room.revealed.add(ev.attackerId);
      if (ev.defenderId) room.revealed.add(ev.defenderId);
      return;
    }
    if (ev.result === 'attacker') {
      if (ev.defenderId) room.revealed.add(ev.defenderId);
    } else {
      if (ev.attackerId) room.revealed.add(ev.attackerId);
    }
    if (ev.defender === 'dilei' && ev.defenderId) room.revealed.add(ev.defenderId);
  }

  function revealAll(room) {
    if (!room.state) return;
    for (const k in room.state.pieces) room.revealed.add(room.state.pieces[k].id);
  }

  // Финальная позиция и журнал уходят в архив (таблица games).
  function archiveGame(room) {
    if (closed || !store) return;
    try {
      store.archiveGame({
        code: room.code,
        finishedAt: Date.now(),
        winner: room.winner,
        reason: room.reason,
        redName: room.players.red ? room.players.red.name : null,
        blueName: room.players.blue ? room.players.blue.name : null,
        moves: room.seq,
        log: room.log,
        state: room.state,
      });
    } catch (err) { console.error('не удалось сохранить партию в архив', room.code, err.message); }
  }

  /* ---------- запись хода ---------- */
  function commit(room, mv, note) {
    const ev = QI.applyMove(room.state, mv);
    room.state = ev.state;
    room.seq++;
    room.lastMove = { from: ev.from, to: ev.to };

    revealCombat(room, ev);

    const who = SIDE_RU[ev.side];
    const from = QI.cellName(ev.from), to = QI.cellName(ev.to);
    const aName = QI.TYPE[ev.piece].name;
    let entry;

    if (!ev.defender) {
      entry = { text: `${who}: ${aName} ${from} → ${to}`, cls: 'move' };
    } else {
      const dName = room.revealed.has(ev.defenderId) ? QI.TYPE[ev.defender].name : 'закрытая фигура';
      const res = ev.result === 'attacker' ? 'побеждает атакующий'
        : ev.result === 'defender' ? 'атакующий гибнет' : 'гибнут оба';
      entry = { text: `${who}: ${aName} ${from} × ${dName} ${to} — ${res}`, cls: 'fight' };
    }
    if (note) entry.text += ` · ${note}`;
    log(room, entry.text, entry.cls);
    // гибель главкома раскрывает его флаг: информация публичная
    for (const side of ev.flagRevealed || []) {
      log(room, `${SIDE_RU[side]}: главком погиб — флаг раскрыт.`, 'win');
    }

    if (ev.winner) {
      room.status = 'over';
      room.winner = ev.winner;
      room.reason = ev.reason;
      revealAll(room);
      log(room, `Партия окончена: победа ${who} — ${REASON[ev.reason] || ev.reason}`, 'win');
      clearTimer(room);
      archiveGame(room);
    } else {
      armTimer(room);
    }
    room.lastActivity = Date.now();
    broadcast(room);
  }

  /* ---------- стороны и снимки ---------- */
  function snapshot(room, p) {
    const opp = room.players[QI.other(p.side)];
    const hasGame = !!room.state;
    return {
      t: 'snap',
      code: room.code,
      you: p.side,
      status: room.status,
      last: room.lastMove,
      view: hasGame ? QI.publicView(room.state, p.side, room.revealed) : { pieces: {}, turn: 'red', you: p.side },
      revealed: [...room.revealed],
      log: room.log,
      seq: room.seq,
      deadline: room.status === 'playing' ? room.deadline : 0,
      moveMs,
      winner: room.winner,
      reason: room.reason,
      rematch: room.rematch,
      me: { name: p.name, side: p.side, connected: true },
      opponent: opp ? { name: opp.name, side: opp.side, connected: opp.connected } : null,
    };
  }

  function sendSnap(room, p) {
    if (p && p.conn && p.conn.open) p.conn.send(snapshot(room, p));
  }

  // Каждая рассылка — это изменение состояния: сохраняем комнату в SQLite.
  function broadcast(room) {
    if (closed) return;
    if (persistRooms) {
      try { store.saveRoom(room); } catch (err) { console.error('не удалось сохранить комнату', room.code, err.message); }
    }
    for (const side of ['red', 'blue']) sendSnap(room, room.players[side]);
  }

  function error(conn, code, message) {
    if (conn && conn.open) conn.send({ t: 'error', code, message });
  }

  /* ---------- комнаты ---------- */
  function newRoom(code) {
    return {
      code,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      state: null,
      revealed: new Set(),
      log: [],
      seq: 0,
      status: 'waiting',
      lastMove: null,
      winner: null,
      reason: null,
      players: { red: null, blue: null },
      deadline: 0,
      moveTimer: null,
      rematch: { red: false, blue: false },
    };
  }

  function newPlayer(side, name, conn) {
    return { token: newToken(), name: cleanName(name), side, conn, connected: true, graceTimer: null };
  }

  function attach(client, room, player) {
    client.room = room;
    client.player = player;
    player.conn = client.conn;
    player.connected = true;
  }

  function startGame(room) {
    room.state = QI.createGame();
    room.revealed = new Set();
    room.log = [];
    room.seq = 0;
    room.status = 'playing';
    room.winner = null;
    room.reason = null;
    room.rematch = { red: false, blue: false };
    log(room, 'Партия началась. Красные ходят первыми, фигуры соперника закрыты.', 'info');
    room.lastActivity = Date.now();
    armTimer(room);
  }

  // Восстановление активных комнат из SQLite после перезапуска сервера.
  function restoreRooms() {
    if (!store) return 0;
    let count = 0;
    try {
      for (const row of store.loadRooms(Date.now() - roomTtlMs)) {
        if (rooms.has(row.code)) continue;
        const room = newRoom(row.code);
        room.createdAt = row.createdAt || room.createdAt;
        room.status = row.status === 'playing' ? 'playing' : 'waiting';
        // комнаты, сохранённые до правила раскрытия флага, доигрываются по старым правилам
        if (row.state && row.state.flagReveal === undefined) {
          row.state.flagReveal = false;
          row.state.flagShown = { red: false, blue: false };
        }
        room.state = row.state || null;
        room.revealed = new Set(Array.isArray(row.revealed) ? row.revealed : []);
        room.log = Array.isArray(row.log) ? row.log : [];
        room.seq = Number(row.seq) || 0;
        room.winner = row.winner || null;
        room.reason = row.reason || null;
        room.rematch = row.rematch || { red: false, blue: false };
        room.lastMove = row.lastMove || null;
        for (const p of row.players || []) {
          room.players[p.side] = {
            token: p.token,
            name: p.name,
            side: p.side,
            conn: null,
            connected: false,
            graceTimer: null,
          };
        }
        rooms.set(room.code, room);
        count += 1;
      }
    } catch (err) {
      console.error('не удалось восстановить комнаты:', err.message);
    }
    return count;
  }

  /* ---------- сообщения ---------- */
  function doCreate(client, msg) {
    if (rooms.size >= maxRooms) return error(client.conn, 'busy', 'Сервер перегружен, попробуйте позже');
    const bucket = client.ip ? ipBucket(client.ip) : null;
    if (bucket && bucket.rooms >= roomsPerIp) {
      return error(client.conn, 'limit', 'Слишком много комнат с одного адреса, попробуйте позже');
    }
    if (bucket) bucket.rooms += 1;
    let code = newCode();
    while (rooms.has(code)) code = newCode();
    const room = newRoom(code);
    rooms.set(code, room);
    const p = newPlayer('red', msg.name, client.conn);
    room.players.red = p;
    attach(client, room, p);
    log(room, `Комната создана. ${p.name} за красных. Ждём второго игрока.`, 'info');
    client.conn.send({ t: 'room', code, token: p.token, side: p.side });
    sendSnap(room, p);
  }

  function doJoin(client, msg) {
    const bucket = client.ip ? ipBucket(client.ip) : null;
    if (!joinAllowed(bucket)) return error(client.conn, 'limit', 'Слишком много попыток, попробуйте позже');
    const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { joinFailed(bucket); return error(client.conn, 'bad-code', 'Код комнаты — шесть символов'); }
    const room = rooms.get(code);
    if (!room) { joinFailed(bucket); return error(client.conn, 'no-room', 'Комната не найдена — проверьте код'); }
    const token = typeof msg.token === 'string' ? msg.token : '';

    // возврат на своё место
    for (const side of ['red', 'blue']) {
      const p = room.players[side];
      if (!p || !token || p.token !== token) continue;
      if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
      if (p.conn && p.conn !== client.conn && p.conn.open) { try { p.conn.close(); } catch { /* уже мёртв */ } }
      attach(client, room, p);
      room.lastActivity = Date.now();
      if (room.status === 'playing') log(room, `${p.name} вернулся в партию.`, 'info');
      if (room.status === 'playing') armTimer(room);
      client.conn.send({ t: 'room', code, token: p.token, side: p.side, reconnected: true });
      broadcast(room);
      return;
    }

    // новая посадка
    const side = !room.players.blue ? 'blue' : (!room.players.red ? 'red' : null);
    if (!side) { joinFailed(bucket); return error(client.conn, 'full', 'В комнате уже двое'); }
    const p = newPlayer(side, msg.name, client.conn);
    room.players[side] = p;
    attach(client, room, p);
    room.lastActivity = Date.now();
    log(room, `${p.name} зашёл за ${colorWord(side)}.`, 'info');
    client.conn.send({ t: 'room', code, token: p.token, side: p.side });
    if (room.players.red && room.players.blue && room.status !== 'playing') startGame(room);
    broadcast(room);
  }

  function doMove(client, msg) {
    const { room, player } = client;
    if (!room || !player) return error(client.conn, 'no-room', 'Вы не в комнате');
    if (room.status !== 'playing') return error(client.conn, 'not-playing', 'Партия сейчас не идёт');
    if (room.state.turn !== player.side) return error(client.conn, 'not-your-turn', 'Сейчас ход соперника');
    if (Number(msg.seq) !== room.seq) { sendSnap(room, player); return; }

    const from = msg.from, to = msg.to;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return error(client.conn, 'bad-move', 'Некорректный ход');
    if (from < 0 || from >= QI.N || to < 0 || to >= QI.N) return error(client.conn, 'bad-move', 'Некорректный ход');
    const src = room.state.pieces[from];
    if (!src || src.side !== player.side) return error(client.conn, 'bad-move', 'Это не ваша фигура');
    if (!QI.movesFrom(room.state, from).some(m => m.to === to)) {
      return error(client.conn, 'illegal', 'Так ходить нельзя');
    }
    commit(room, { from, to }, null);
  }

  function doResign(client) {
    const { room, player } = client;
    if (!room || !player || room.status !== 'playing') return;
    room.status = 'over';
    room.winner = QI.other(player.side);
    room.reason = 'resign';
    revealAll(room);
    clearTimer(room);
    log(room, `${player.name} сдался. Победа за ${colorWord(room.winner)}.`, 'win');
    room.lastActivity = Date.now();
    archiveGame(room);
    broadcast(room);
  }

  function doRematch(client) {
    const { room, player } = client;
    if (!room || !player || room.status !== 'over') return;
    room.rematch[player.side] = true;
    room.lastActivity = Date.now();
    if (room.rematch.red && room.rematch.blue) {
      const red = room.players.red, blue = room.players.blue;
      room.players.red = blue;
      room.players.blue = red;
      if (room.players.red) room.players.red.side = 'red';
      if (room.players.blue) room.players.blue.side = 'blue';
      startGame(room);
    }
    broadcast(room);
  }

  function doLeave(client) {
    const { room, player } = client;
    if (!room || !player) return;
    if (room.status === 'playing') doResign(client);
    room.players[player.side] = null;
    if (player.graceTimer) clearTimeout(player.graceTimer);
    client.room = null;
    client.player = null;
    room.lastActivity = Date.now();
    if (!room.players.red && !room.players.blue) {
      clearTimer(room);
      rooms.delete(room.code);
      if (store) { try { store.deleteRoom(room.code); } catch (err) { console.error('store delete error', err.message); } }
    }
    else broadcast(room);
  }

  function onMessage(client, msg) {
    const now = Date.now();
    client.hits = client.hits.filter(t => now - t < 10000);
    client.hits.push(now);
    if (client.hits.length > 60) { client.conn.close(); return; }

    switch (msg.t) {
      case 'hello': {
        const v = Number(msg.v);
        if (Number.isFinite(v) && v !== PROTOCOL) {
          error(client.conn, 'outdated', 'Версия клиента не совпадает с сервером — обновите страницу');
          client.conn.close();
          return;
        }
        client.conn.send({ t: 'hello', v: PROTOCOL, version: VERSION });
        return;
      }
      case 'create': return doCreate(client, msg);
      case 'join': return doJoin(client, msg);
      case 'move': return doMove(client, msg);
      case 'resign': return doResign(client);
      case 'rematch': return doRematch(client);
      case 'leave': return doLeave(client);
      default: return;
    }
  }

  function onClose(client) {
    const { room, player } = client;
    if (!room || !player) return;
    if (player.conn !== client.conn) return; // старый сокет после переподключения
    player.conn = null;
    player.connected = false;
    room.lastActivity = Date.now();
    if (room.status === 'playing') {
      log(room, `${player.name} отключился, ждём ${Math.round(graceMs / 1000)} с.`, 'info');
      if (player.graceTimer) clearTimeout(player.graceTimer);
      const side = player.side;
      player.graceTimer = setTimeout(() => {
        player.graceTimer = null;
        if (player.connected || room.status !== 'playing') return;
        room.status = 'over';
        room.winner = QI.other(side);
        room.reason = 'abandon';
        revealAll(room);
        clearTimer(room);
        log(room, `${player.name} не вернулся. Победа за ${colorWord(room.winner)} по неявке.`, 'win');
        archiveGame(room);
        broadcast(room);
      }, graceMs);
    }
    // если оба офлайн — останавливаем часы, чтобы ходы не делались в пустоту
    if (!anyOnline(room)) clearTimer(room);
    broadcast(room);
  }

  /* ---------- HTTP ---------- */
  const SECURITY_HEADERS = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'geolocation=(), microphone=(), camera=()',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
      + "script-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
  // Одиночная игра — автономный файл со встроенным скриптом и ИИ в Blob-Worker.
  // Она доверенная и статическая, поэтому только для неё ослабляем script-src/worker-src.
  const SOLO_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
    + "script-src 'self' 'unsafe-inline' blob:; connect-src 'self' ws: wss:; worker-src blob:; "
    + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  // Сжатая и несжатая версии статики кешируются по имени+mtime.
  const fileCache = new Map();

  function loadFile(name) {
    const full = path.join(ROOT, name);
    const st = fs.statSync(full);
    const key = name + ':' + st.mtimeMs;
    let hit = fileCache.get(key);
    if (!hit) {
      const data = fs.readFileSync(full);
      const etag = '"' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 16) + '"';
      hit = { data, etag, gzip: zlib.gzipSync(data, { level: 9 }) };
      fileCache.set(key, hit);
      // не держим в памяти старые версии файлов
      for (const k of fileCache.keys()) if (!k.startsWith(name + ':')) fileCache.delete(k);
    }
    return hit;
  }

  // HSTS только когда соединение действительно https (напрямую или через доверенный прокси)
  function httpHeaders(req, pathname) {
    const https = Boolean(req.socket && req.socket.encrypted)
      || (trustProxy && String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https');
    const base = pathname === '/junqi.html'
      ? { ...SECURITY_HEADERS, 'content-security-policy': SOLO_CSP }
      : SECURITY_HEADERS;
    return https
      ? { ...base, 'strict-transport-security': 'max-age=31536000' }
      : base;
  }

  const server = http.createServer((req, res) => {
    try {
      handleHttp(req, res);
    } catch (err) {
      console.error('http error', err && err.message);
      try {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
        }
        res.end('500');
      } catch { /* соединение уже закрыто */ }
    }
  });

  function handleHttp(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('400');
      return;
    }
    const SEC = httpHeaders(req, url.pathname);
    const sendJson = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...SEC,
      });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/healthz') {
      const players = [...rooms.values()].reduce((n, r) =>
        n + (r.players.red && r.players.red.connected ? 1 : 0) + (r.players.blue && r.players.blue.connected ? 1 : 0), 0);
      const body = JSON.stringify({
        ok: true,
        version: VERSION,
        protocol: PROTOCOL,
        rooms: rooms.size,
        players,
        conns: conns.size,
        persisted: persistRooms,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SEC });
      res.end(body);
      return;
    }

    // Архив завершённых партий (только если включено хранилище).
    if (url.pathname === '/api/games') {
      if (!store) return sendJson(503, { error: 'archives-disabled' });
      if (!apiAllowed(ipBucket(ipOf(req)))) return sendJson(429, { error: 'rate-limited' });
      const rawLimit = Number(url.searchParams.get('limit'));
      const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 20;
      return sendJson(200, { games: store.listGames(limit) });
    }
    if (url.pathname.startsWith('/api/games/')) {
      if (!store) return sendJson(503, { error: 'archives-disabled' });
      if (!apiAllowed(ipBucket(ipOf(req)))) return sendJson(429, { error: 'rate-limited' });
      let code = '';
      try {
        code = decodeURIComponent(url.pathname.slice('/api/games/'.length))
          .toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      } catch {
        return sendJson(400, { error: 'bad-code' });
      }
      if (!code) return sendJson(400, { error: 'bad-code' });
      const game = store.getGame(code);
      if (!game) return sendJson(404, { error: 'not-found' });
      return sendJson(200, game);
    }

    // Старые ссылки-приглашения /?room=… сразу открывают сетевой клиент.
    const roomEntry = url.searchParams.has('room')
      && (url.pathname === '/' || url.pathname === '/index.html')
      ? STATIC['/app.html']
      : null;
    const entry = roomEntry || STATIC[url.pathname];
    if (!entry) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...SEC });
      res.end('404');
      return;
    }

    let file;
    try { file = loadFile(entry[0]); } catch {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', ...SEC });
      res.end('500');
      return;
    }

    const headers = {
      'content-type': entry[1],
      'cache-control': 'no-cache',
      etag: file.etag,
      vary: 'accept-encoding',
      ...SEC,
    };
    if (req.headers['if-none-match'] === file.etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (gz) {
      headers['content-encoding'] = 'gzip';
      res.writeHead(200, headers);
      res.end(file.gzip);
      return;
    }
    res.writeHead(200, headers);
    res.end(file.data);
  }

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
    // чужой Origin не пускаем: иначе любой сайт может открывать соединения от имени игрока
    const origin = req.headers.origin;
    if (origin) {
      let sameHost = false;
      try { sameHost = new URL(origin).host === String(req.headers.host || ''); } catch { sameHost = false; }
      const allowed = String(process.env.ALLOWED_ORIGINS || '')
        .split(',').map(s => s.trim()).filter(Boolean);
      if (!sameHost && !allowed.includes(origin)) {
        try { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); } catch { /* уже закрыт */ }
        socket.destroy();
        return;
      }
    }
    const ip = ipOf(req);
    const bucket = ipBucket(ip);
    if (bucket.conns >= connsPerIp) {
      try { socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); } catch { /* уже закрыт */ }
      socket.destroy();
      return;
    }
    bucket.conns += 1;
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + 'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n',
    );
    socket.setNoDelay(true);
    const conn = new WsConn(socket);
    const client = { conn, room: null, player: null, hits: [], ip };
    conns.add(client);
    conn.onmessage = msg => { try { onMessage(client, msg); } catch (err) { console.error('message error', err); } };
    conn.onclose = () => {
      conns.delete(client);
      bucket.conns = Math.max(0, bucket.conns - 1);
      try { onClose(client); } catch (err) { console.error('close error', err); }
    };
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      const busy = (room.players.red && room.players.red.connected) || (room.players.blue && room.players.blue.connected);
      if (!busy && now - room.lastActivity > roomTtlMs) {
        clearTimer(room);
        rooms.delete(code);
        if (store) { try { store.deleteRoom(code); } catch (err) { console.error('store delete error', err.message); } }
      }
    }
    // чистим статистику адресов, иначе карта растёт от разовых подключений
    for (const [ip, b] of ipStats) {
      if (b.conns > 0 || b.rooms > 0) continue;
      if (now <= b.reset) continue;
      b.api = (b.api || []).filter(t => now - t < 60000);
      b.joins = (b.joins || []).filter(t => now - t < 60000);
      if (b.api.length || b.joins.length) continue;
      ipStats.delete(ip);
    }
  }, 60000);
  if (sweep.unref) sweep.unref();

  // Heartbeat: ping всем и закрытие мёртвых соединений (иначе «тихий» сокет живёт часами).
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const c of conns) {
      if (!c.conn.open) { conns.delete(c); continue; }
      if (now - c.conn.lastSeen > connTimeoutMs) { c.conn.close(); continue; }
      c.conn.ping();
    }
  }, heartbeatMs);
  if (heartbeat.unref) heartbeat.unref();

  function close() {
    closed = true;
    clearInterval(sweep);
    clearInterval(heartbeat);
    for (const room of rooms.values()) {
      clearTimer(room);
      for (const side of ['red', 'blue']) {
        const p = room.players[side];
        if (p && p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
      }
    }
    for (const c of conns) { try { c.conn.close(); } catch { /* ignore */ } }
    conns.clear();
    ipStats.clear();
    if (store) { try { store.close(); } catch { /* уже закрыта */ } }
    return new Promise(resolve => server.close(() => resolve()));
  }

  // Аккуратное завершение: предупредить игроков и закрыть сокеты.
  async function shutdown(message) {
    for (const c of conns) {
      try { c.conn.send({ t: 'server', message: message || 'Сервер перезапускается, переподключитесь' }); } catch { /* уже закрыт */ }
    }
    await new Promise(r => setTimeout(r, 60));
    await close();
  }

  restoreRooms();

  return {
    server,
    rooms,
    close,
    shutdown,
    info: { protocol: PROTOCOL, version: VERSION },
    listen(port = 0, host = '0.0.0.0') {
      return new Promise(resolve => server.listen(port, host, () => resolve(server.address())));
    },
  };
}

/* ---------- запуск из консоли ---------- */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const dbFile = process.env.DB_FILE || path.join(ROOT, 'junqi.db');
  let store = null;
  try {
    store = openStore(dbFile);
    console.log(`база партий: ${dbFile}`);
  } catch (err) {
    console.error(`не удалось открыть SQLite (${dbFile}): ${err.message}`);
    console.error('партии не будут сохраняться');
  }
  const app = createApp({
    moveMs: Number(process.env.MOVE_MS || 60000),
    graceMs: Number(process.env.GRACE_MS || 60000),
    store,
  });
  const addr = await app.listen(port);
  const shown = addr.port;
  console.log(`军棋 сервер слушает ${addr.address}:${shown}`);
  console.log(`  версия ${VERSION}, протокол ${PROTOCOL}`);
  console.log(`  локально:  http://localhost:${shown}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) console.log(`  в сети:    http://${ni.address}:${shown}`);
    }
  }

  let stopping = false;
  const stop = async sig => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: завершаемся, предупреждаем игроков`);
    await app.shutdown('Сервер перезапускается — переподключитесь');
    process.exit(0);
  };
  process.on('SIGTERM', () => { stop('SIGTERM'); });
  process.on('SIGINT', () => { stop('SIGINT'); });
}
