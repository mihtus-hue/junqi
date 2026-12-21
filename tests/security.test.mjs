// Аудит безопасности сетевого сервера: лимиты, валидация, устойчивость к мусору.
// Запуск: node tests/security.test.mjs

import net from 'node:net';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openStore, sqliteAvailable } from '../store.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const store = sqliteAvailable() ? openStore(':memory:') : null;
const app = createApp({ roomTtlMs: 7 * 24 * 60 * 60 * 1000, trustProxy: true, store });
const addr = await app.listen(0, '127.0.0.1');
const PORT = addr.port;
const BASE = `http://127.0.0.1:${PORT}`;

/* ---------- сырой TCP: рукопожатие и кадры ---------- */
function connectRaw() {
  return new Promise((resolve, reject) => {
    const s = net.connect(PORT, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
}

function readHead(socket, ms = 2000) {
  return new Promise(resolve => {
    let buf = '';
    const done = () => { socket.off('data', onData); resolve(buf); };
    const timer = setTimeout(done, ms);
    function onData(d) {
      buf += d.toString('latin1');
      if (buf.includes('\r\n\r\n')) { clearTimeout(timer); done(); }
    }
    socket.on('data', onData);
  });
}

function handshake(socket, extra = '') {
  socket.write(
    'GET /ws HTTP/1.1\r\n'
    + `Host: 127.0.0.1:${PORT}\r\n`
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n'
    + 'Sec-WebSocket-Version: 13\r\n'
    + extra
    + '\r\n',
  );
}

function frame(opcode, payload, mask = true) {
  const p = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = p.length;
  const head = [];
  head.push(0x80 | opcode);
  const maskBit = mask ? 0x80 : 0;
  if (len < 126) head.push(maskBit | len);
  else if (len < 65536) { head.push(maskBit | 126); head.push((len >> 8) & 0xff, len & 0xff); }
  else {
    head.push(maskBit | 127);
    const b = Buffer.alloc(8);
    b.writeBigUInt64BE(BigInt(len));
    for (const x of b) head.push(x);
  }
  const h = Buffer.from(head);
  if (!mask) return Buffer.concat([h, p]);
  const key = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(p);
  for (let i = 0; i < body.length; i++) body[i] ^= key[i & 3];
  return Buffer.concat([h, key, body]);
}

const closed = socket => new Promise(resolve => {
  const timer = setTimeout(() => resolve(false), 2500);
  socket.on('close', () => { clearTimeout(timer); resolve(true); });
  socket.on('error', () => { clearTimeout(timer); resolve(true); });
});

/* 1. мусорный URL не роняет сервер */
{
  const s = await connectRaw();
  s.write('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  const head = await readHead(s);
  ok(/^HTTP\/1\.1 (400|404|500)/.test(head), 'мусорный URL получает ошибку, а не падение: ' + head.split('\r\n')[0]);
  s.destroy();
  eq((await fetch(`${BASE}/healthz`)).ok, true, 'сервер жив после мусорного URL');
}

/* 2. длина архива ограничивается, мусор в limit не ломает запрос */
if (store) {
  for (const q of ['abc', '-5', '0', '100000', '']) {
    const r = await fetch(`${BASE}/api/games${q === '' ? '' : '?limit=' + q}`);
    eq(r.status, 200, 'limit=' + JSON.stringify(q) + ' обрабатывается: ' + r.status);
    const body = await r.json();
    ok(Array.isArray(body.games), 'архив вернул массив');
    ok(body.games.length <= 100, 'не больше 100 записей: ' + body.games.length);
  }

  /* 3. битый процент и мусорный код — 400, без падения */
  for (const p of ['/api/games/%E0%A4%A', '/api/games/@@@', '/api/games/%']) {
    const r = await fetch(BASE + p);
    eq(r.status, 400, 'битый код ' + p + ' -> 400');
  }
  eq((await fetch(`${BASE}/healthz`)).ok, true, 'сервер жив после битых кодов');

  /* 4. ограничение частоты API */
  let limited = 0;
  for (let i = 0; i < 130; i++) {
    const r = await fetch(`${BASE}/api/games?limit=1`);
    if (r.status === 429) limited++;
  }
  ok(limited > 0, 'частота запросов к архиву ограничена: ' + limited);
  eq((await fetch(`${BASE}/healthz`)).ok, true, 'healthz доступен всегда');
}

/* 5. слишком большой кадр закрывает соединение */
{
  const s = await connectRaw();
  handshake(s);
  const head = await readHead(s);
  ok(/^HTTP\/1\.1 101/.test(head), 'рукопожатие прошло');
  s.write(frame(1, Buffer.alloc(100 * 1024, 0x41)));
  ok(await closed(s), 'огромный кадр закрывает соединение');
  eq((await fetch(`${BASE}/healthz`)).ok, true, 'сервер жив после огромного кадра');
}

/* 6. немаскированный кадр отклоняется */
{
  const s = await connectRaw();
  handshake(s);
  await readHead(s);
  s.write(frame(1, JSON.stringify({ t: 'hello', v: 1 }), false));
  ok(await closed(s), 'немаскированный кадр закрывает соединение');
}

/* 7. чужой Origin не допускается, свой — да */
{
  const s = await connectRaw();
  handshake(s, 'Origin: https://evil.example\r\n');
  const head = await readHead(s);
  ok(/^HTTP\/1\.1 403/.test(head), 'чужой Origin получает 403: ' + head.split('\r\n')[0]);
  s.destroy();
}
{
  const s = await connectRaw();
  handshake(s, `Origin: http://127.0.0.1:${PORT}\r\n`);
  const head = await readHead(s);
  ok(/^HTTP\/1\.1 101/.test(head), 'свой Origin допускается');
  s.destroy();
}

/* 8. строгие типы координат хода (до перебора кодов: он блокирует join с этого IP) */
{
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox = [];
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => inbox.push(JSON.parse(ev.data));
  ws.send(JSON.stringify({ t: 'create', name: 'Тест' }));
  await sleep(250);
  const room = inbox.find(m => m.t === 'room');
  const ws2 = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox2 = [];
  await new Promise((res, rej) => { ws2.onopen = res; ws2.onerror = rej; });
  ws2.onmessage = ev => inbox2.push(JSON.parse(ev.data));
  ws2.send(JSON.stringify({ t: 'join', code: room.code, name: 'Второй' }));
  await sleep(400);
  ws.send(JSON.stringify({ t: 'move', from: '12', to: 13, seq: 0 }));
  await sleep(250);
  const err = inbox.find(m => m.t === 'error' && m.code === 'bad-move');
  ok(!!err, 'строковые координаты отклоняются как bad-move: ' + JSON.stringify(inbox.filter(m => m.t === 'error')));
  ws.close(); ws2.close();
  await sleep(200);
}

/* 9. перебор кодов комнат ограничен */
{
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const errors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'error') errors.push(m.code);
  };
  for (let i = 0; i < 25; i++) ws.send(JSON.stringify({ t: 'join', code: 'ZZZZZZ', name: 'bot' }));
  await sleep(500);
  ok(errors.includes('limit'), 'перебор кодов упирается в лимит: ' + [...new Set(errors)].join(','));
  ws.close();
}

/* 10. имя очищается от разметки и bidi-подмен */
{
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox = [];
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => inbox.push(JSON.parse(ev.data));
  ws.send(JSON.stringify({ t: 'create', name: '<b>Зло</b>\u202eАня' }));
  await sleep(300);
  const snap = inbox.find(m => m.t === 'snap');
  ok(!!snap, 'получен снимок комнаты');
  const name = snap.me.name;
  ok(!/[<>]/.test(name), 'в имени нет угловых скобок: ' + JSON.stringify(name));
  ok(!/[\u202a-\u202e]/.test(name), 'в имени нет bidi-подмен');
  ok(name.length <= 16, 'длина имени ограничена: ' + name.length);
  ws.close();
}

/* 11. HSTS только по https-запросу (через доверенный прокси) */
{
  const plain = await fetch(`${BASE}/junqi.html`);
  eq(plain.headers.get('strict-transport-security'), null, 'по http HSTS не выдаётся');
  const sec = await fetch(`${BASE}/junqi.html`, { headers: { 'x-forwarded-proto': 'https' } });
  ok(/max-age=/.test(sec.headers.get('strict-transport-security') || ''), 'по https HSTS выдаётся');
  eq(sec.headers.get('x-content-type-options'), 'nosniff', 'заголовки безопасности на месте');
}

await app.close();
if (store) { try { store.close(); } catch { /* уже закрыта */ } }

console.log('OK: ' + checks + ' проверок пройдено');
