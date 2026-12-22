// Тесты сохранения партий в SQLite: восстановление после «перезапуска»,
// реконнект в восстановленную комнату, архив завершённых партий и API.
// Запуск: node tests/store.test.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openStore } from '../store.js';
import { QI } from '../engine.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'junqi-db-'));
const dbFile = path.join(dir, 'junqi.db');

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const client = {
      ws,
      send: obj => ws.send(JSON.stringify(obj)),
      next(pred, ms = 5000) {
        return new Promise((res, rej) => {
          const i = inbox.findIndex(pred);
          if (i >= 0) { res(inbox.splice(i, 1)[0]); return; }
          const w = { pred, res };
          waiters.push(w);
          setTimeout(() => {
            const k = waiters.indexOf(w);
            if (k >= 0) { waiters.splice(k, 1); rej(new Error('таймаут: ' + pred.toString())); }
          }, ms);
        });
      },
      close: () => { try { ws.close(); } catch { /* закрыт */ } },
    };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      const i = waiters.findIndex(w => w.pred(m));
      if (i >= 0) waiters.splice(i, 1)[0].res(m);
      else inbox.push(m);
    };
    ws.onopen = () => resolve(client);
    ws.onerror = () => reject(new Error('не удалось подключиться'));
  });
}

const isRoom = m => m.t === 'room';
const isSnap = m => m.t === 'snap';

/* ---------- первая «жизнь» сервера ---------- */
const store1 = openStore(dbFile);
const app1 = createApp({ store: store1, roomTtlMs: 60000, sweepMs: 20 });
const addr1 = await app1.listen(0, '127.0.0.1');
const ws1 = `ws://127.0.0.1:${addr1.port}/ws`;

const a1 = await connect(ws1);
a1.send({ t: 'create', name: 'Аня', mode: 'hidden' });
const roomMsg = await a1.next(isRoom);
const code = roomMsg.code;
const tokenRed = roomMsg.token;
ok(/^[A-Z0-9]{6}$/.test(code), 'комната создана');

const b1 = await connect(ws1);
b1.send({ t: 'join', code, name: 'Борис' });
const blueMsg = await b1.next(isRoom);
const tokenBlue = blueMsg.token;

const play1 = await a1.next(m => isSnap(m) && m.status === 'playing');
eq(play1.seq, 0, 'партия началась');

// первый ход красных
function pickMove(view, side) {
  for (let i = 0; i < QI.N; i++) {
    const p = view.pieces[i];
    if (!p || p.side !== side) continue;
    const mv = QI.movesFrom(view, i);
    if (mv.length) return { from: i, to: mv[0].to };
  }
  throw new Error('нет ходов');
}
const mv = pickMove(play1.view, 'red');
a1.send({ t: 'move', from: mv.from, to: mv.to, seq: play1.seq });
await a1.next(m => isSnap(m) && m.seq === 1);

// «перезапуск»: закрываем клиентов (в журнале появятся отметки об отключении) и сервер
a1.close();
b1.close();
await sleep(100);

const room = app1.rooms.get(code);
const before = {
  seq: room.seq,
  status: room.status,
  visibility: room.visibility,
  turn: room.state.turn,
  pieces: Object.keys(room.state.pieces).length,
  revealed: room.revealed.size,
  log: room.log.length,
  lastActivity: room.lastActivity,
};
ok(before.pieces >= 48, 'на доске есть фигуры');
ok(before.log >= 2, 'журнал заполнен');

await app1.close();

/* ---------- вторая «жизнь»: состояние восстановлено ---------- */
const store2 = openStore(dbFile);
const app2 = createApp({ store: store2, roomTtlMs: 60000, sweepMs: 20 });
const addr2 = await app2.listen(0, '127.0.0.1');
const restored = app2.rooms.get(code);
ok(!!restored, 'комната восстановлена из SQLite');
eq(restored.seq, before.seq, 'номер хода сохранён');
eq(restored.status, before.status, 'статус сохранён');
eq(restored.visibility, before.visibility, 'режим партии сохранён');
eq(restored.state.turn, before.turn, 'очередь хода сохранена');
eq(Object.keys(restored.state.pieces).length, before.pieces, 'позиция сохранена');
eq(restored.revealed.size, before.revealed, 'вскрытые фигуры сохранены');
eq(restored.log.length, before.log, 'журнал сохранён');
eq(restored.players.red.token, tokenRed, 'токен красных сохранён');
eq(restored.players.blue.token, tokenBlue, 'токен синих сохранён');
eq(restored.players.red.connected, false, 'после рестарта никто не подключён');
ok(Math.abs(restored.lastActivity - before.lastActivity) < 1000, 'время последней активности восстановлено');
ok(!('deadline' in restored), 'таймера хода у комнаты больше нет');

// игрок возвращается по токену — попадает в ту же партию
const a2 = await connect(`ws://127.0.0.1:${addr2.port}/ws`);
a2.send({ t: 'join', code, token: tokenRed, name: 'Аня' });
const back = await a2.next(isRoom);
eq(back.reconnected, true, 'сервер узнал игрока после перезапуска');
const snap2 = await a2.next(isSnap);
eq(snap2.seq, before.seq, 'клиент получил ту же позицию');
eq(Object.keys(snap2.view.pieces).length, before.pieces, 'срез содержит всю позицию');
ok(!('deadline' in snap2), 'в снимке нет часов хода');

/* ---------- завершение партии уходит в архив ---------- */
// второй игрок возвращается, чтобы партия была полноценной
const b2 = await connect(`ws://127.0.0.1:${addr2.port}/ws`);
b2.send({ t: 'join', code, token: tokenBlue, name: 'Борис' });
await b2.next(isRoom);
await b2.next(isSnap);

a2.send({ t: 'resign' });
const over = await a2.next(m => isSnap(m) && m.status === 'over');
eq(over.reason, 'resign', 'партия завершена сдачей');

const list = await (await fetch(`http://127.0.0.1:${addr2.port}/api/games`)).json();
eq(list.games.length, 1, 'архив содержит одну партию');
eq(list.games[0].code, code, 'в архиве та же комната');
eq(list.games[0].winner, 'blue', 'в архиве записан победитель');
ok(list.games[0].moves >= before.seq, 'в архиве число ходов');

const detail = await (await fetch(`http://127.0.0.1:${addr2.port}/api/games/${code}`)).json();
eq(detail.code, code, 'детали партии доступны');
ok(Array.isArray(detail.log) && detail.log.length > 0, 'журнал партии в архиве');
ok(detail.state && Object.keys(detail.state.pieces).length === before.pieces, 'финальная позиция в архиве');

a2.close();
b2.close();
await sleep(100);
await app2.close();

/* ---------- третья «жизнь»: завершённая партия не восстанавливается ---------- */
const store3 = openStore(dbFile);
const app3 = createApp({ store: store3 });
const addr3 = await app3.listen(0, '127.0.0.1');
eq(app3.rooms.size, 0, 'завершённые комнаты не восстанавливаются');
eq(store3.listGames(10).length, 1, 'архив пережил ещё один перезапуск');

const health = await (await fetch(`http://127.0.0.1:${addr3.port}/healthz`)).json();
eq(health.persisted, true, 'healthz сообщает о включённом хранилище');

/* ---------- комната удаляется вместе с записями ---------- */
store3.deleteRoom(code);
eq(store3.listGames(10).length, 1, 'удаление комнаты не трогает архив');

await app3.close();
await sleep(50);
try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* останется в temp */ }
console.log(`OK: ${checks} проверок пройдено`);
