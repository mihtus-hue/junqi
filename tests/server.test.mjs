// Интеграционные тесты сетевого сервера: комнаты, скрытые фигуры, ходы, реконнект
// и неторопливое ожидание без таймеров.
// Запуск:  node tests/server.test.mjs

import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { QI } from '../engine.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

const app = createApp({ roomTtlMs: 60000, sweepMs: 20 });
const addr = await app.listen(0, '127.0.0.1');
const WS_URL = `ws://127.0.0.1:${addr.port}/ws`;

/* ---------- тестовый клиент ---------- */
function connectClient(url = WS_URL) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const client = {
      ws,
      inbox,
      send(obj) { ws.send(JSON.stringify(obj)); },
      next(pred, ms = 3000) {
        return new Promise((res, rej) => {
          const i = inbox.findIndex(pred);
          if (i >= 0) { res(inbox.splice(i, 1)[0]); return; }
          const w = { pred, res };
          waiters.push(w);
          const t = setTimeout(() => {
            const k = waiters.indexOf(w);
            if (k >= 0) {
              waiters.splice(k, 1);
              const seen = inbox.map(m => `${m.t}${m.seq !== undefined ? '/seq' + m.seq : ''}${m.code ? '/' + m.code : ''}${m.status ? '/' + m.status : ''}`);
              rej(new Error('таймаут ожидания: ' + pred.toString() + ' | в ящике: ' + seen.join(', ')));
            }
          }, ms);
          if (t.unref) t.unref();
          w.timer = t;
        });
      },
      close() { try { ws.close(); } catch { /* уже закрыт */ } },
    };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.t === 'snap') client.lastSnap = m;
      const i = waiters.findIndex(w => w.pred(m));
      if (i >= 0) {
        const [w] = waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.res(m);
      } else inbox.push(m);
    };
    ws.onopen = () => resolve(client);
    ws.onerror = () => reject(new Error('не удалось подключиться'));
  });
}

const isRoom = m => m.t === 'room';
const isSnap = m => m.t === 'snap';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- сценарий ---------- */
const red = await connectClient();
red.send({ t: 'create', name: 'Аня', mode: 'hidden' });
const roomMsg = await red.next(isRoom);
ok(/^[A-Z0-9]{6}$/.test(roomMsg.code), 'код комнаты из 6 символов');
eq(roomMsg.side, 'red', 'создатель за красных');
ok(typeof roomMsg.token === 'string' && roomMsg.token.length >= 16, 'выдан токен');

const code = roomMsg.code;
const redToken = roomMsg.token;

const redWait = await red.next(isSnap);
eq(redWait.status, 'waiting', 'комната ждёт второго игрока');

const blue = await connectClient();
blue.send({ t: 'join', code, name: 'Борис' });
const blueRoom = await blue.next(isRoom);
eq(blueRoom.side, 'blue', 'второй игрок за синих');
eq(blueRoom.code, code, 'та же комната');

const redPlay = await red.next(m => isSnap(m) && m.status === 'playing');
const bluePlay = await blue.next(m => isSnap(m) && m.status === 'playing');
eq(redPlay.seq, 0, 'партия началась с нулевого хода');

/* ---------- скрытые фигуры ---------- */
for (const [snap, side] of [[redPlay, 'red'], [bluePlay, 'blue']]) {
  let mine = 0, hidden = 0;
  for (const k in snap.view.pieces) {
    const p = snap.view.pieces[k];
    if (p.side === side) { ok(!!p.type, `своя фигура видна (${side})`); mine++; }
    else { ok(p.type === null, `чужая фигура закрыта (${side})`); ok(p.hidden === true, 'есть пометка закрытой'); hidden++; }
  }
  eq(mine, 25, `видно 25 своих (${side})`);
  eq(hidden, 25, `скрыто 25 чужих (${side})`);
  ok(!('state' in snap), 'сервер не присылает истинное состояние');
}

/* ---------- обычный ход ---------- */
function firstMove(view, side) {
  for (let i = 0; i < QI.N; i++) {
    const p = view.pieces[i];
    if (!p || p.side !== side) continue;
    const moves = QI.movesFrom(view, i);
    if (moves.length) return { from: i, to: moves[0].to };
  }
  throw new Error('у стороны нет ходов — расстановка сломана');
}

const mv1 = firstMove(redPlay.view, 'red');
red.send({ t: 'move', from: mv1.from, to: mv1.to, seq: redPlay.seq });
const afterRed = await red.next(m => isSnap(m) && m.seq === 1);
const afterRedBlue = await blue.next(m => isSnap(m) && m.seq === 1);
eq(afterRed.view.turn, 'blue', 'после хода красных ходят синие');
eq(afterRedBlue.view.turn, 'blue', 'синие видят тот же ход');
ok(afterRed.log.length > redPlay.log.length, 'журнал пополнился');

/* ---------- нелегальные ходы ---------- */
blue.send({ t: 'move', from: mv1.from, to: mv1.to, seq: 1 });
const errTurn = await blue.next(m => m.t === 'error');
eq(errTurn.code, 'bad-move', 'нельзя ходить чужой фигурой');

const bluePiece = Object.entries(afterRedBlue.view.pieces).find(([, p]) => p.side === 'blue')[0];
blue.send({ t: 'move', from: Number(bluePiece), to: Number(bluePiece), seq: 1 });
const errOwn = await blue.next(m => m.t === 'error');
ok(['illegal', 'bad-move'].includes(errOwn.code), 'нельзя «ходить» фигурой на своё же поле');

red.send({ t: 'move', from: mv1.from, to: mv1.to, seq: 1 });
const errSeq = await red.next(m => m.t === 'error');
eq(errSeq.code, 'not-your-turn', 'красные не могут ходить вне очереди');

/* ---------- вскрытие в бою: гибнет атакующий ---------- */
const room = app.rooms.get(code);

// Готовит комнате заданную позицию и синхронизирует seq с последним снимком клиента.
function stage(pieces, turn = 'red') {
  const seq = red.lastSnap.seq;
  room.state = { pieces, turn };
  room.revealed = new Set();
  room.status = 'playing';
  room.winner = null;
  room.reason = null;
  room.seq = seq;
  room.lastMove = null;
  return seq;
}

{
  const from = QI.idx(11, 1), to = QI.idx(11, 2);
  const seq = stage({
    [from]: { id: 9001, side: 'red', type: 'paizhang' },
    [to]: { id: 9002, side: 'blue', type: 'lianzhang' },
  });
  red.send({ t: 'move', from, to, seq });
  const s = await red.next(m => isSnap(m) && m.seq === seq + 1);
  eq(s.view.pieces[from], undefined, 'атакующий погиб');
  ok(s.view.pieces[to] && s.view.pieces[to].type === null, 'выживший остался закрытым');
  ok(s.log.some(e => e.text.includes('закрытая фигура')), 'журнал не выдаёт выжившего');
  ok(s.revealed.includes(9001), 'погибший вскрыт');
  ok(!s.revealed.includes(9002), 'выживший не вскрыт');
}

/* ---------- вскрытие в бою: гибнет защитник ---------- */
{
  const from = QI.idx(11, 1), to = QI.idx(11, 2);
  const seq = stage({
    [from]: { id: 9101, side: 'red', type: 'siling' },
    [to]: { id: 9102, side: 'blue', type: 'gongbing' },
  });
  red.send({ t: 'move', from, to, seq });
  const s = await red.next(m => isSnap(m) && m.seq === seq + 1);
  ok(s.view.pieces[to] && s.view.pieces[to].type === 'siling', 'атакующий занял поле и виден');
  ok(s.revealed.includes(9102), 'погибший защитник вскрыт');
  ok(s.log.some(e => e.text.includes('Сапёр')), 'в журнале есть звание погибшего');
}

/* ---------- мина: выживший защитник вскрывается ---------- */
{
  const from = QI.idx(11, 1), to = QI.idx(11, 3);
  const seq = stage({
    [from]: { id: 9201, side: 'red', type: 'lvzhang' },
    [to]: { id: 9202, side: 'blue', type: 'dilei' },
  });
  red.send({ t: 'move', from, to, seq });
  const s = await red.next(m => isSnap(m) && m.seq === seq + 1);
  ok(s.revealed.includes(9201), 'подорвавшийся вскрыт');
  ok(s.revealed.includes(9202), 'мина вскрыта после срабатывания');
  ok(s.log.some(e => e.text.includes('Мина')), 'в журнале видно мину');
}

/* ---------- победа по флагу ---------- */
{
  const from = QI.idx(11, 2), to = QI.idx(12, 2);
  const seq = stage({
    [from]: { id: 9301, side: 'red', type: 'siling' },
    [to]: { id: 9302, side: 'blue', type: 'junqi' },
  });
  red.send({ t: 'move', from, to, seq });
  const s = await red.next(m => isSnap(m) && m.status === 'over');
  eq(s.winner, 'red', 'победа по флагу');
  eq(s.reason, 'flag', 'причина победы');
  ok(s.revealed.includes(9302), 'флаг вскрыт');
  ok(s.revealed.includes(9301), 'после победы вскрыт и победитель');
  for (const k in s.view.pieces) ok(!!s.view.pieces[k].type, 'после партии все фигуры открыты');
}

/* ---------- сдача и реванш со сменой сторон ---------- */
{
  // возвращаем нормальную партию
  const fresh = QI.createGame();
  stage(fresh.pieces, 'red');
  red.send({ t: 'resign' });
  const over = await red.next(m => isSnap(m) && m.status === 'over' && m.reason === 'resign');
  eq(over.winner, 'blue', 'сдался красный — победа синих');

  red.send({ t: 'rematch' });
  blue.send({ t: 'rematch' });
  const againRed = await red.next(m => isSnap(m) && m.status === 'playing' && m.seq === 0);
  const againBlue = await blue.next(m => isSnap(m) && m.status === 'playing' && m.seq === 0);
  eq(againRed.you, 'blue', 'после реванша красный стал синим');
  eq(againBlue.you, 'red', 'после реванша синий стал красным');
}

/* ---------- реконнект по токену ---------- */
{
  const seqBefore = app.rooms.get(code).seq;
  const redStateBefore = JSON.stringify(app.rooms.get(code).state);
  blue.close();
  const paused = await red.next(m => isSnap(m) && m.opponent && m.opponent.connected === false);
  ok(paused.status === 'playing', 'партия не обрывается сразу');

  const blue2 = await connectClient();
  blue2.send({ t: 'join', code, token: blueRoom.token, name: 'Борис' });
  const backRoom = await blue2.next(isRoom);
  eq(backRoom.reconnected, true, 'сервер узнал вернувшегося');
  const backSnap = await blue2.next(isSnap);
  eq(backSnap.seq, seqBefore, 'состояние не потеряно');
  eq(JSON.stringify(app.rooms.get(code).state), redStateBefore, 'партия на сервере не изменилась');

  const redSeesBack = await red.next(m => isSnap(m) && m.opponent && m.opponent.connected === true);
  ok(!!redSeesBack, 'соперник видит возвращение');

  /* ---------- отсутствие не наказывается ---------- */
  blue2.close();
  const offline = await red.next(m => isSnap(m) && m.opponent && m.opponent.connected === false);
  eq(offline.status, 'playing', 'после отключения партия продолжается');
  await sleep(1400);
  eq(app.rooms.get(code).status, 'playing', 'после старого grace-времени всё ещё ждём');
  eq(app.rooms.get(code).seq, seqBefore, 'за игрока не сделано случайных ходов');

  const blue3 = await connectClient();
  blue3.send({ t: 'join', code, token: blueRoom.token, name: 'Борис' });
  await blue3.next(isRoom);
  const afterReturn = await blue3.next(isSnap);
  eq(afterReturn.seq, seqBefore, 'ожидание сохранило партию');
  await red.next(m => isSnap(m) && m.opponent && m.opponent.connected === true);
  blue3.close();
}

/* ---------- таймера хода нет ---------- */
{
  const timerApp = createApp({ roomTtlMs: 60000, sweepMs: 20 });
  const timerAddr = await timerApp.listen(0, '127.0.0.1');
  const timerUrl = `ws://127.0.0.1:${timerAddr.port}/ws`;

  const r2 = await connectClient(timerUrl);
  r2.send({ t: 'create', name: 'Таймер' });
  const room2 = await r2.next(isRoom);
  const b2 = await connectClient(timerUrl);
  b2.send({ t: 'join', code: room2.code, name: 'Таймер-2' });
  const s0 = await r2.next(m => isSnap(m) && m.status === 'playing');
  eq(s0.seq, 0, 'партия начинается с нулевого хода');
  ok(!('deadline' in s0), 'снимок не содержит дедлайна хода');
  ok(!('moveMs' in s0), 'снимок не содержит длительности хода');
  await sleep(600);
  eq(timerApp.rooms.get(room2.code).seq, 0, 'за паузу не сделан случайный ход');
  r2.close();
  b2.close();
  await timerApp.close();
}

/* ---------- выход в лобби сохраняет место ---------- */
{
  const leaveApp = createApp({ roomTtlMs: 60000, sweepMs: 20 });
  const leaveAddr = await leaveApp.listen(0, '127.0.0.1');
  const leaveUrl = `ws://127.0.0.1:${leaveAddr.port}/ws`;
  const r3 = await connectClient(leaveUrl);
  r3.send({ t: 'create', name: 'Лобби-1' });
  const room3 = await r3.next(isRoom);
  const b3 = await connectClient(leaveUrl);
  b3.send({ t: 'join', code: room3.code, name: 'Лобби-2' });
  await r3.next(m => isSnap(m) && m.status === 'playing');
  r3.send({ t: 'leave' });
  const gone = await b3.next(m => isSnap(m) && m.opponent && m.opponent.connected === false);
  eq(gone.status, 'playing', 'выход в лобби не считается сдачей');
  const kept = leaveApp.rooms.get(room3.code);
  ok(!!kept.players.red && !!kept.players.blue, 'оба места в комнате сохранены');
  const r4 = await connectClient(leaveUrl);
  r4.send({ t: 'join', code: room3.code, token: room3.token, name: 'Лобби-1' });
  const returned = await r4.next(isSnap);
  eq(returned.status, 'playing', 'в комнату можно вернуться по токену');
  r4.close();
  b3.close();
  await leaveApp.close();
}

/* ---------- TTL: комната истекает без победителя ---------- */
{
  const expApp = createApp({ roomTtlMs: 60000, sweepMs: 20 });
  const expAddr = await expApp.listen(0, '127.0.0.1');
  const expUrl = `ws://127.0.0.1:${expAddr.port}/ws`;
  const r5 = await connectClient(expUrl);
  r5.send({ t: 'create', name: 'Срок-1' });
  const room5 = await r5.next(isRoom);
  const b5 = await connectClient(expUrl);
  b5.send({ t: 'join', code: room5.code, name: 'Срок-2' });
  await r5.next(m => isSnap(m) && m.status === 'playing');
  expApp.rooms.get(room5.code).lastActivity = Date.now() - 70000;
  const expired = await r5.next(m => isSnap(m) && m.status === 'expired', 3000);
  eq(expired.winner, null, 'истёкшая комната не присуждает победу');
  ok(!expApp.rooms.has(room5.code), 'истёкшая комната удалена из памяти');
  r5.close();
  b5.close();
  await expApp.close();
}

/* ---------- режим партии, вскрытие и журнал для каждого игрока ---------- */
async function modeRoom(mode) {
  const modeApp = createApp({ roomTtlMs: 60000, sweepMs: 20 });
  const addr = await modeApp.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${addr.port}/ws`;
  const r = await connectClient(url);
  const create = { t: 'create', name: 'Режим-1' };
  if (mode) create.mode = mode;
  r.send(create);
  const first = await r.next(isRoom);
  const b = await connectClient(url);
  b.send({ t: 'join', code: first.code, name: 'Режим-2' });
  const rs = await r.next(m => isSnap(m) && m.status === 'playing');
  const bs = await b.next(m => isSnap(m) && m.status === 'playing');
  return { app: modeApp, r, b, code: first.code, rs, bs };
}

function stageMode(t, pieces) {
  const room = t.app.rooms.get(t.code);
  room.state = { pieces, turn: 'red' };
  room.revealed = new Set();
  room.status = 'playing';
  room.winner = null;
  room.reason = null;
  room.seq = t.rs.seq;
  room.lastMove = null;
  return room.seq;
}

{
  const t = await modeRoom(null);
  eq(t.rs.visibility, 'referee', 'без выбора включается закрытая партия');
  const from = QI.idx(11, 1), to = QI.idx(11, 2);
  const seq = stageMode(t, {
    [from]: { id: 9701, side: 'red', type: 'siling' },
    [to]: { id: 9702, side: 'blue', type: 'gongbing' },
    [QI.idx(4, 1)]: { id: 9703, side: 'blue', type: 'paizhang' },
  });
  t.r.send({ t: 'move', from, to, seq });
  const redSees = await t.r.next(m => isSnap(m) && m.seq === seq + 1);
  const blueSees = await t.b.next(m => isSnap(m) && m.seq === seq + 1);
  const redLast = redSees.log.find(e => e.cls === 'fight').text;
  const blueLast = blueSees.log.find(e => e.cls === 'fight').text;
  ok(redLast.includes('Главком') && redLast.includes('закрытая фигура'), 'свой нападавший виден, погибший защитник скрыт');
  ok(!redLast.includes('Сапёр'), 'в закрытой партии звание погибшего защитника не показано');
  ok(blueLast.includes('закрытая фигура') && blueLast.includes('Сапёр'), 'синий видит своё звание, но не чужого нападавшего');
  ok(!blueLast.includes('Главком'), 'чужой нападавший не раскрыт в журнале');
  ok(!redSees.revealed.includes(9702) && !blueSees.revealed.includes(9702), 'обычный погибший не попал в публично вскрытые');
  eq(blueSees.view.pieces[to].type, null, 'синий не видит тип красного нападавшего');
  t.r.close(); t.b.close(); await t.app.close();
}

{
  const t = await modeRoom('hidden');
  eq(t.rs.visibility, 'hidden', 'выбор полуоткрытой сохраняется');
  const from = QI.idx(11, 1), to = QI.idx(11, 2);
  const seq = stageMode(t, {
    [from]: { id: 9711, side: 'red', type: 'siling' },
    [to]: { id: 9712, side: 'blue', type: 'gongbing' },
    [QI.idx(4, 1)]: { id: 9713, side: 'blue', type: 'paizhang' },
  });
  t.r.send({ t: 'move', from, to, seq });
  const redSees = await t.r.next(m => isSnap(m) && m.seq === seq + 1);
  const blueSees = await t.b.next(m => isSnap(m) && m.seq === seq + 1);
  const redFight = redSees.log.find(e => e.cls === 'fight').text;
  const blueFight = blueSees.log.find(e => e.cls === 'fight').text;
  ok(redSees.revealed.includes(9712), 'полуоткрытая вскрывает погибшего защитника');
  ok(redFight.includes('Сапёр'), 'погибший защитник назван в журнале');
  ok(!blueFight.includes('Главком'), 'живой чужой нападавший в журнале скрыт');
  ok(blueFight.includes('Сапёр'), 'погибший свой защитник назван');
  t.r.close(); t.b.close(); await t.app.close();
}

{
  const t = await modeRoom(null);
  const from = QI.idx(11, 1), to = QI.idx(11, 2);
  const seq = stageMode(t, {
    [from]: { id: 9721, side: 'red', type: 'gongbing' },
    [to]: { id: 9722, side: 'blue', type: 'dilei' },
    [QI.idx(4, 1)]: { id: 9723, side: 'blue', type: 'paizhang' },
  });
  t.r.send({ t: 'move', from, to, seq });
  const redSees = await t.r.next(m => isSnap(m) && m.seq === seq + 1);
  const blueSees = await t.b.next(m => isSnap(m) && m.seq === seq + 1);
  const redLast = redSees.log.find(e => e.cls === 'fight').text;
  const blueLast = blueSees.log.find(e => e.cls === 'fight').text;
  ok(redSees.revealed.includes(9722) && blueSees.revealed.includes(9722), 'мина вскрывается взрывом');
  ok(redLast.includes('Мина') && blueLast.includes('Мина'), 'мина названа в журнале обоим');
  ok(redLast.includes('Сапёр'), 'свой сапёр назван в журнале');
  ok(!blueLast.includes('Сапёр'), 'чужой атакующий сапёр скрыт в закрытом журнале');
  t.r.close(); t.b.close(); await t.app.close();
}

{
  const t = await modeRoom('open');
  eq(t.rs.visibility, 'open', 'выбор открытой сохраняется');
  const blueTypes = Object.values(t.rs.view.pieces).filter(p => p.side === 'blue');
  ok(blueTypes.length === 25 && blueTypes.every(p => !!p.type), 'в открытой партии видны все чужие типы');
  t.r.close(); t.b.close(); await t.app.close();
}

/* ---------- мусор не ломает сервер ---------- */
{
  const c = await connectClient();
  c.ws.send('не json');
  c.ws.send(JSON.stringify({ t: 'move' }));
  c.ws.send(JSON.stringify({ t: 'join', code: 'XXXXXX' }));
  const e = await c.next(m => m.t === 'error');
  eq(e.code, 'no-room', 'несуществующая комната');
  c.close();
}

for (const c of [red]) c.close();
await app.close();
await sleep(30);
console.log(`OK: ${checks} проверок пройдено`);
