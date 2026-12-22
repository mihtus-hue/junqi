// Тесты серверной части 3.0.1: healthz, gzip, ETag, заголовки безопасности,
// версия протокола, heartbeat и лимиты по IP.
// Запуск: node tests/server-http.test.mjs

import net from 'node:net';
import http from 'node:http';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const app = createApp({ roomTtlMs: 7 * 24 * 60 * 60 * 1000 });
const addr = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;
const wsBase = `ws://127.0.0.1:${addr.port}/ws`;

/* ---------- healthz ---------- */
{
  const res = await fetch(base + '/healthz');
  eq(res.status, 200, 'healthz отвечает 200');
  eq(res.headers.get('cache-control'), 'no-store', 'healthz не кешируется');
  const body = await res.json();
  eq(body.ok, true, 'healthz: ok');
  eq(body.version, '4.8.0', 'healthz: версия');
  eq(body.protocol, 5, 'healthz: протокол');
  ok(body.rooms === 0 && body.conns === 0, 'healthz: комната и соединения считаются');
  ok(body.uptimeSec >= 0, 'healthz: uptime есть');
}

/* ---------- заголовки безопасности ---------- */
{
  const res = await fetch(base + '/');
  eq(res.status, 200, 'главная страница отдаётся');
  eq(res.headers.get('x-content-type-options'), 'nosniff', 'X-Content-Type-Options');
  eq(res.headers.get('x-frame-options'), 'DENY', 'X-Frame-Options');
  eq(res.headers.get('referrer-policy'), 'no-referrer', 'Referrer-Policy');
  ok((res.headers.get('content-security-policy') || '').includes("default-src 'self'"), 'CSP на месте');
  ok((res.headers.get('permissions-policy') || '').includes('camera=()'), 'Permissions-Policy');
  await res.arrayBuffer();
}

/* ---------- gzip и ETag ---------- */
{
  // fetch (undici) сам разжимает gzip, поэтому сырой ответ читаем через http.request
  const rawGet = (reqPath, headers) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: addr.port, path: reqPath, method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });

  const plain = await rawGet('/styles.css', { 'accept-encoding': 'identity' });
  ok(plain.body.length > 1000, 'CSS отдаётся целиком');
  ok(!plain.headers['content-encoding'], 'без accept-encoding сжатия нет');

  const gz = await rawGet('/styles.css', { 'accept-encoding': 'gzip' });
  eq(gz.headers['content-encoding'], 'gzip', 'gzip включается по accept-encoding');
  ok(gz.body.length < plain.body.length, 'сжатая версия меньше');
  eq(zlib.gunzipSync(gz.body).equals(plain.body), true, 'сжатая версия разворачивается в тот же файл');

  const etag = plain.headers.etag;
  ok(!!etag, 'ETag присутствует');
  const cached = await fetch(base + '/styles.css', { headers: { 'if-none-match': etag } });
  eq(cached.status, 304, 'повторный запрос с ETag даёт 304');
}

/* ---------- 404 ---------- */
{
  const res = await fetch(base + '/nope');
  eq(res.status, 404, 'неизвестный путь — 404');
  eq(res.headers.get('x-content-type-options'), 'nosniff', 'заголовки безопасности и на 404');
}

/* ---------- рукопожатие и версия протокола ---------- */
function connectRaw(pred, ms = 3000, helloV = 5) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsBase);
    const seen = [];
    const timer = setTimeout(() => reject(new Error('таймаут WS: ' + JSON.stringify(seen))), ms);
    if (timer.unref) timer.unref();
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: helloV }));
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      seen.push(m);
      if (pred(m)) { clearTimeout(timer); resolve({ ws, seen, msg: m }); }
    };
    ws.onerror = () => { /* закрытие тоже интересно */ };
  });
}

{
  const { ws, msg } = await connectRaw(m => m.t === 'hello');
  eq(msg.v, 5, 'сервер сообщает версию протокола');
  eq(msg.version, '4.8.0', 'сервер сообщает версию сборки');
  ws.close();
}

{
  const r = await connectRaw(m => m.t === 'error' && m.code === 'outdated', 3000, 999);
  eq(r.msg.code, 'outdated', 'несовпадение версии отклоняется');
  const closed = await new Promise(res => {
    r.ws.onclose = () => res(true);
    setTimeout(() => res(false), 1500);
  });
  ok(closed, 'после несовпадения версии сокет закрывается');
}

/* ---------- heartbeat ---------- */
{
  const hb = createApp({ heartbeatMs: 40, connTimeoutMs: 150 });
  const a = await hb.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${a.port}/ws`;

  // обычный клиент отвечает на ping и остаётся жив дольше таймаута
  const alive = new WebSocket(url);
  await new Promise(res => { alive.onopen = res; });
  await sleep(500);
  eq(alive.readyState, 1, 'живой клиент не отключается heartbeat-ом');
  alive.close();
  await sleep(100);

  // «мёртвый» клиент: сырой TCP, рукопожатие без ответов на ping
  const deadClosed = await new Promise((resolve, reject) => {
    const sock = net.connect(a.port, '127.0.0.1', () => {
      const key = Buffer.from('0123456789abcdef').toString('base64');
      sock.write(
        'GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
        + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const timer = setTimeout(() => { sock.destroy(); resolve(false); }, 3000);
    sock.resume(); // читаем ping-ы, но не отвечаем
    sock.on('close', () => { clearTimeout(timer); resolve(true); });
    sock.on('error', err => { clearTimeout(timer); reject(err); });
  });
  ok(deadClosed, 'мёртвое соединение закрывается по таймауту heartbeat');

  await hb.close();
}

/* ---------- лимит комнат с одного IP ---------- */
{
  const lim = createApp({ roomsPerIp: 2 });
  const a = await lim.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${a.port}/ws`;

  const client = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  client.onmessage = ev => {
    const m = JSON.parse(ev.data);
    const i = waiters.findIndex(w => w.pred(m));
    if (i >= 0) waiters.splice(i, 1)[0].res(m);
    else inbox.push(m);
  };
  const next = pred => new Promise((res, rej) => {
    const i = inbox.findIndex(pred);
    if (i >= 0) return res(inbox.splice(i, 1)[0]);
    const w = { pred, res };
    waiters.push(w);
    setTimeout(() => rej(new Error('таймаут')), 3000);
  });
  await new Promise(res => { client.onopen = res; });

  client.send(JSON.stringify({ t: 'create', name: 'A' }));
  await next(m => m.t === 'room');
  client.send(JSON.stringify({ t: 'create', name: 'B' }));
  await next(m => m.t === 'room');
  client.send(JSON.stringify({ t: 'create', name: 'C' }));
  const err = await next(m => m.t === 'error');
  eq(err.code, 'limit', 'третья комната с того же IP отклоняется');
  client.close();
  await lim.close();
}

/* ---------- graceful shutdown ---------- */
{
  const sd = createApp();
  const a = await sd.listen(0, '127.0.0.1');
  const ws = new WebSocket(`ws://127.0.0.1:${a.port}/ws`);
  await new Promise(res => { ws.onopen = res; });
  const got = new Promise(resolve => {
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.t === 'server') resolve(m); };
  });
  await sd.shutdown('Сервер обновляется');
  const msg = await got;
  ok(msg.message.includes('Сервер'), 'при остановке игрок получает уведомление');
}

await app.close();
await sleep(50);
console.log(`OK: ${checks} проверок пройдено`);
