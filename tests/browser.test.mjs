// Сквозной тест онлайн-клиента в настоящем браузере через DevTools-протокол:
// создаём комнату Node-клиентом, браузер заходит вторым, делает ход, проверяем
// скрытые фигуры, журнал и состояние, снимаем скриншот.
//
// Запуск:  node tests/browser.test.mjs
// Нужен установленный Edge/Chrome и разрешение на запуск процесса браузера.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.js';
import { QI } from '../engine.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const browserPath = CANDIDATES.find(p => fs.existsSync(p));
if (!browserPath) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- сервер ---------- */
const app = createApp({ roomTtlMs: 300000, sweepMs: 20 });
const addr = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;

/* ---------- Node-клиент: хозяин комнаты ---------- */
function wsClient(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  const c = {
    ws,
    send: o => ws.send(JSON.stringify(o)),
    next(pred, ms = 8000) {
      return new Promise((res, rej) => {
        const i = inbox.findIndex(pred);
        if (i >= 0) { res(inbox.splice(i, 1)[0]); return; }
        const w = { pred, res };
        waiters.push(w);
        const t = setTimeout(() => {
          const k = waiters.indexOf(w);
          if (k >= 0) { waiters.splice(k, 1); rej(new Error('таймаут: ' + pred.toString())); }
        }, ms);
        if (t.unref) t.unref();
        w.t = t;
      });
    },
  };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    const i = waiters.findIndex(w => w.pred(m));
    if (i >= 0) { const [w] = waiters.splice(i, 1); clearTimeout(w.t); w.res(m); }
    else inbox.push(m);
  };
  return new Promise(res => { ws.onopen = () => res(c); });
}

const host = await wsClient(`ws://127.0.0.1:${addr.port}/ws`);
host.send({ t: 'create', name: 'Хозяин' });
const roomMsg = await host.next(m => m.t === 'room');
const code = roomMsg.code;
ok(/^[A-Z0-9]{6}$/.test(code), 'комната создана');

/* ---------- браузер ---------- */
const debugPort = 9300 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'junqi-e2e-'));
const pageUrl = `${base}/index.html?room=${code}&lang=ru`;

const child = spawn(browserPath, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--no-sandbox',
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${debugPort}`,
  '--window-size=1280,1040',
  'about:blank',
], { stdio: 'ignore' });

async function targetWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const list = await res.json();
      const page = list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* ещё не поднялся */ }
    await sleep(150);
  }
  throw new Error('не дождались DevTools-порта');
}

const cdpUrl = await targetWs();
const cdp = new WebSocket(cdpUrl);
await new Promise(res => { cdp.onopen = res; });

let msgId = 0;
const pending = new Map();
cdp.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) rej(new Error(m.error.message)); else res(m.result);
  }
};
const cdpSend = (method, params = {}) => new Promise((res, rej) => {
  const id = ++msgId;
  pending.set(id, { res, rej });
  cdp.send(JSON.stringify({ id, method, params }));
});

async function evaluate(expression) {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await cdpSend('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (out.exceptionDetails) {
        throw new Error('JS ошибка: ' + (out.exceptionDetails.exception?.description || JSON.stringify(out.exceptionDetails)));
      }
      return out.result.value;
    } catch (err) {
      const transient = /context was destroyed|Cannot find context|Inspected target navigated/i.test(err.message);
      if (!transient || attempt > 30) throw err;
      await sleep(200);
    }
  }
}

await cdpSend('Runtime.enable');
await cdpSend('Page.enable');
await cdpSend('Page.navigate', { url: pageUrl });
await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    if (document.readyState === 'complete' && location.href.includes('index.html')) return location.href;
    await sleep(100);
  }
  return location.href;
})()`);

/* ---------- браузер вошёл в комнату ---------- */
const joined = await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 60; i++) {
    const game = document.getElementById('gameScreen');
    if (game && !game.classList.contains('hidden') && document.querySelectorAll('.cell').length === 60) return true;
    await sleep(100);
  }
  return false;
})()`);
ok(joined, 'браузер открыл игровой экран');
checks++;

const waiting = await evaluate(`document.getElementById('status').textContent`);
ok(/Ждём второго игрока|Ход/.test(waiting), 'статус обновился: ' + waiting);

/* ---------- хозяин делает первый ход ---------- */
const hostPlay = await host.next(m => m.t === 'snap' && m.status === 'playing');
function pickMove(view, side) {
  for (let i = 0; i < QI.N; i++) {
    const p = view.pieces[i];
    if (!p || p.side !== side) continue;
    const moves = QI.movesFrom(view, i);
    if (moves.length) return { from: i, to: moves[0].to };
  }
  throw new Error('нет ходов');
}
const hv = pickMove(hostPlay.view, 'red');
host.send({ t: 'move', from: hv.from, to: hv.to, seq: hostPlay.seq });
const afterHost = await host.next(m => m.t === 'snap' && m.seq === 1);

const counts = { red: 0, blue: 0 };
for (const p of Object.values(afterHost.view.pieces)) counts[p.side]++;

/* ---------- браузер видит закрытые фигуры ---------- */
const view = await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    if (document.getElementById('status').textContent.includes('Ваш ход')) break;
    await sleep(100);
  }
  const back = document.querySelectorAll('.piece.back').length;
  const flagged = document.querySelectorAll('.piece.back .back-mark').length;
  const own = [...document.querySelectorAll('.piece')].filter(el => !el.classList.contains('back')).length;
  return {
    backs: back, backMarks: flagged, own,
    cells: document.querySelectorAll('.cell').length,
    room: document.getElementById('roomPill').textContent,
    status: document.getElementById('status').textContent,
    log: document.querySelectorAll('#log .e').length,
    numeric: document.querySelectorAll('.piece .face').length,
    symbols: document.querySelectorAll('.piece .sym').length,
  };
})()`);

eq(view.cells, 60, 'на доске 60 пунктов');
eq(view.backs, counts.red, 'все чужие фигуры закрыты (' + counts.red + ')');
eq(view.backMarks, counts.red, 'у закрытых фигур есть рубашка');
eq(view.own, counts.blue, 'свои фигуры открыты (' + counts.blue + ')');
eq(view.numeric + view.symbols, counts.blue, 'у своих фигур цифры или пиктограммы');
eq(view.backs + view.own, counts.red + counts.blue, 'на доске ровно столько фигур, сколько знает сервер');
ok(view.room.includes(code), 'виден код комнаты');
ok(view.status.includes('Ваш ход'), 'браузер видит свой ход: ' + view.status);
ok(view.log >= 1, 'журнал заполнен');

/* ---------- браузер делает ход ---------- */
const clicked = await evaluate(`(async () => {
  const cells = [...document.querySelectorAll('.cell')];
  for (const c of cells) {
    const piece = c.querySelector('.piece');
    if (!piece || piece.classList.contains('back')) continue;
    c.click();
    const target = document.querySelector('.cell .dot, .cell .ring');
    if (target) { target.parentElement.click(); return { from: c.dataset.i }; }
    c.click();
  }
  return { from: null };
})()`);
ok(clicked.from !== null, 'браузер выбрал фигуру с ходами');

const afterMove = await host.next(m => m.t === 'snap' && m.seq === 2, 10000);
eq(afterMove.seq, 2, 'ход из браузера дошёл до сервера');
eq(afterMove.view.turn, 'red', 'после хода браузера очередь хозяина');
ok(afterMove.log.length >= 2, 'в журнале обе стороны');

const afterDom = await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  await sleep(400);
  return {
    log: document.querySelectorAll('#log .e').length,
    status: document.getElementById('status').textContent,
    last: document.querySelectorAll('.cell.last-from, .cell.last-to').length,
  };
})()`);
ok(afterDom.log >= 2, 'журнал в браузере обновился');
ok(afterDom.last >= 2, 'последний ход подсвечен');

/* ---------- неторопливая партия: в лобби без сдачи и возврат ---------- */
await evaluate(`document.getElementById('btn-newroom').click(), true`);
const inLobby = await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    const lobby = document.getElementById('lobby');
    if (lobby.style.display !== 'none' && !document.getElementById('resumeCard').hidden) break;
    await sleep(80);
  }
  return {
    lobby: document.getElementById('lobby').style.display !== 'none',
    resumeShown: !document.getElementById('resumeCard').hidden,
    lastRoom: localStorage.getItem('junqi.lastRoom'),
    token: localStorage.getItem('junqi.token.' + ${JSON.stringify(code)}),
  };
})()`);
ok(inLobby.lobby && inLobby.resumeShown, 'в лобби видна карточка продолжения');
eq(inLobby.lastRoom, code, 'код комнаты сохранён для возврата');
ok(!!inLobby.token, 'токен не стёрт при выходе в лобби');

await host.next(m => m.t === 'snap' && m.opponent && m.opponent.connected === false);
eq(app.rooms.get(code).status, 'playing', 'выход в лобби не сдал партию');
const hv2 = pickMove(afterMove.view, 'red');
host.send({ t: 'move', from: hv2.from, to: hv2.to, seq: afterMove.seq });
const whileAway = await host.next(m => m.t === 'snap' && m.seq === afterMove.seq + 1);
eq(whileAway.view.turn, 'blue', 'отсутствующий соперник не мешает сделать ход');

await evaluate(`document.getElementById('btn-resume').click(), true`);
ok(await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    const game = document.getElementById('gameScreen');
    if (!game.classList.contains('hidden') && document.getElementById('status').textContent.includes('Ваш ход')) return true;
    await sleep(100);
  }
  return false;
})()`), 'продолжение партии вернуло за стол');
await host.next(m => m.t === 'snap' && m.opponent && m.opponent.connected === true);

/* ---------- соперник закрыл вкладку: ждём, а не побеждаем по таймеру ---------- */
host.ws.close();
ok(await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    if (document.getElementById('status').textContent.includes('соперник не в сети')) return true;
    await sleep(100);
  }
  return false;
})()`), 'офлайн соперника виден в статусе');
await sleep(1400);
eq(app.rooms.get(code).status, 'playing', 'после старого grace партия всё ещё ждёт');
eq(app.rooms.get(code).seq, afterMove.seq + 1, 'за отсутствующего не сделано случайного хода');
const stillWaiting = await evaluate(`({
  status: document.getElementById('status').textContent,
  over: document.getElementById('overOverlay').classList.contains('show')
})`);
ok(stillWaiting.status.includes('соперник не в сети') && !stillWaiting.over, 'таймер не закончил партию');

const host2 = await wsClient(`ws://127.0.0.1:${addr.port}/ws`);
host2.send({ t: 'join', code, token: roomMsg.token, name: 'Хозяин' });
await host2.next(m => m.t === 'room' && m.reconnected === true);
await host2.next(m => m.t === 'snap' && m.status === 'playing');
ok(await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    const s = document.getElementById('status').textContent;
    if (s.includes('Ваш ход') && !s.includes('не в сети')) return true;
    await sleep(100);
  }
  return false;
})()`), 'возвращение соперника сразу видно в статусе');

/* ---------- скриншот ---------- */
const shot = await cdpSend('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(ROOT, 'preview-online.png'), Buffer.from(shot.data, 'base64'));
ok(fs.statSync(path.join(ROOT, 'preview-online.png')).size > 20000, 'скриншот сохранён');

/* ---------- истёкшая комната возвращает в лобби без победителя ---------- */
app.rooms.get(code).lastActivity = Date.now() - 310000;
ok(await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 80; i++) {
    const lobby = document.getElementById('lobby');
    if (lobby.style.display !== 'none' && document.getElementById('lobbyErr').textContent.includes('Срок комнаты')) return true;
    await sleep(100);
  }
  return false;
})()`), 'истёкшая комната возвращает в лобби');

/* ---------- уборка ---------- */
try { await cdpSend('Browser.close'); } catch { /* уже закрыт */ }
try { child.kill(); } catch { /* уже мёртв */ }
host.ws.close();
host2.ws.close();
await app.close();
await sleep(200);
fs.rmSync(profile, { recursive: true, force: true });
console.log(`OK: ${checks} проверок пройдено`);
