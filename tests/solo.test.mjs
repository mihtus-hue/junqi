// Сквозной тест одиночной игры в настоящем браузере: скрытые фигуры, ход, ответ ИИ,
// открытый режим, тема, разбор партии.
// Запуск: node tests/solo.test.mjs

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file:///' + path.join(ROOT, 'junqi.html').replace(/\\/g, '/') + '?lang=ru';

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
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

const debugPort = 9900 + Math.floor(Math.random() * 90);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'junqi-solo-'));
const child = spawn(browserPath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--allow-file-access-from-files', '--no-sandbox',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`,
  '--window-size=1280,1000', 'about:blank',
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
  throw new Error('не дождались DevTools');
}

const cdp = new WebSocket(await targetWs());
await new Promise(res => { cdp.onopen = res; });

let msgId = 0;
const pending = new Map();
const pageErrors = [];
cdp.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') {
    pageErrors.push(m.params.exceptionDetails?.exception?.description || 'exception');
  }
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
      if (out.exceptionDetails) throw new Error('JS: ' + (out.exceptionDetails.exception?.description || 'ошибка'));
      return out.result.value;
    } catch (err) {
      const transient = /context was destroyed|Cannot find context|Inspected target navigated/i.test(err.message);
      if (!transient || attempt > 30) throw err;
      await sleep(200);
    }
  }
}

async function waitFor(expr, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await evaluate(expr)) return true;
    await sleep(80);
  }
  return false;
}

await cdpSend('Runtime.enable');
await cdpSend('Page.enable');
await cdpSend('Page.navigate', { url: PAGE });

ok(await waitFor('document.querySelectorAll(".cell").length === 60'), 'доска отрисована');

const initial = await evaluate(`({
  own: document.querySelectorAll('.piece.red').length,
  backs: document.querySelectorAll('.piece.back').length,
  legendRows: document.querySelectorAll('#legend tbody tr').length,
  theme: document.documentElement.dataset.theme || 'dark'
})`);
eq(initial.own, 25, 'свои 25 фигур видны');
eq(initial.backs, 25, 'фигуры соперника закрыты по умолчанию');
eq(initial.legendRows, 12, 'таблица фигур заполнена');

/* старт партии */
await evaluate(`document.getElementById('btn-start').click(), true`);
ok(await waitFor(`document.getElementById('status').textContent.includes('ваш ход')`), 'партия началась, ход человека');

const playState = await evaluate(`({
  backs: document.querySelectorAll('.piece.back').length,
  own: document.querySelectorAll('.piece.red').length,
  score: document.getElementById('score').textContent,
  log: document.querySelectorAll('#log .e').length
})`);
eq(playState.backs, 25, 'в скрытом режиме 25 закрытых фигур');
eq(playState.own, 25, 'свои фигуры открыты');
ok(playState.log >= 2, 'журнал заполнен');

/* ход человека + ответ компьютера */
const moved = await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const cells = [...document.querySelectorAll('.cell')];
  for (const c of cells) {
    const p = c.querySelector('.piece');
    if (!p || p.classList.contains('back')) continue;
    c.click();
    const t = document.querySelector('.cell .dot, .cell .ring');
    if (t) { t.parentElement.click(); return true; }
    c.click();
  }
  return false;
})()`);
ok(moved, 'удалось сделать ход');
ok(await waitFor(`document.querySelectorAll('#log .e').length >= 4 && document.getElementById('status').textContent.includes('ваш ход')`, 12000),
  'компьютер ответил, ход снова у человека');

const afterAi = await evaluate(`({
  log: document.querySelectorAll('#log .e').length,
  trail: document.querySelectorAll('#trail polyline').length,
  backs: document.querySelectorAll('.piece.back').length,
  revealedEnemy: document.querySelectorAll('.piece.revealed').length
})`);
ok(afterAi.log >= 4, 'в журнале есть ходы обеих сторон');
ok(afterAi.backs >= 20, 'закрытые фигуры соперника остаются закрытыми');
ok(afterAi.backs + afterAi.revealedEnemy <= 25, 'видимых фигур соперника не больше 25');
eq(await evaluate(`document.getElementById('hint').textContent`).then(t => t.startsWith('Соперник')), false,
  'в игре с компьютером повтора хода нет');

/* ---------- скорость анимации ---------- */
{
  const durations = await evaluate(`(() => {
    const q = window.__junqi;
    const path = [0, 1, 2, 3, 4, 5];
    const out = {};
    for (const s of ['fast', 'normal', 'slow', 'off']) { q.applySpeed(s); out[s] = q.moveDuration(path); }
    q.applySpeed('normal');
    return out;
  })()`);
  ok(durations.fast < durations.normal && durations.normal < durations.slow,
    'скорости упорядочены: ' + JSON.stringify(durations));
  eq(durations.off, 0, 'режим «без анимации» отключает движение');
  ok(durations.normal >= 500, 'обычная скорость заметно медленнее прежней: ' + durations.normal + ' мс');

  const cap = await evaluate(`(() => {
    const q = window.__junqi;
    q.applySpeed('normal');
    const long = Array.from({ length: 24 }, (_, i) => i);
    const d = q.moveDuration(long);
    q.applySpeed('normal');
    return d;
  })()`);
  eq(cap, 1200, 'длинный маршрут ограничен потолком');

  await evaluate(`(() => {
    const s = document.getElementById('speed');
    s.value = 'slow';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  eq(await evaluate(`window.__junqi.S.speed`), 'slow', 'переключатель скорости работает');
  eq(await evaluate(`localStorage.getItem('junqi.speed')`), 'slow', 'выбор скорости сохраняется');
  await evaluate(`(() => {
    const s = document.getElementById('speed');
    s.value = 'normal';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
}

/* скриншот боевой партии со скрытыми фигурами — для README */
{
  const shot = await cdpSend('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(ROOT, 'preview.png'), Buffer.from(shot.data, 'base64'));
}

/* открытый режим */
await evaluate(`(() => {
  const v = document.getElementById('visibility');
  v.value = 'open';
  document.getElementById('btn-new').click();
  return true;
})()`);
ok(await waitFor(`document.querySelectorAll('.piece.back').length === 0`), 'в открытом режиме закрытых фигур нет');

const openState = await evaluate(`(() => {
  document.getElementById('btn-start').click();
  return {
    backs: document.querySelectorAll('.piece.back').length,
    faces: document.querySelectorAll('.piece .face, .piece .sym').length
  };
})()`);
eq(openState.backs, 0, 'в открытой партии все фигуры с лицами');
ok(openState.faces >= 45, 'у фигур есть цифры и пиктограммы');

/* светлая тема */
await evaluate(`document.getElementById('btn-theme').click(), true`);
const theme = await evaluate(`document.documentElement.dataset.theme`);
eq(theme, 'light', 'тема переключается');

/* сдача и разбор */
await evaluate(`(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const cells = [...document.querySelectorAll('.cell')];
  for (const c of cells) {
    const p = c.querySelector('.piece');
    if (!p || p.classList.contains('back')) continue;
    c.click();
    const t = document.querySelector('.cell .dot, .cell .ring');
    if (t) { t.parentElement.click(); return true; }
    c.click();
  }
  return false;
})()`);
ok(await waitFor(`document.querySelectorAll('#log .e').length >= 4`, 12000), 'в открытой партии сделан ход и ответ');
await evaluate(`document.getElementById('btn-resign').click(), true`);
ok(await waitFor(`document.getElementById('overOverlay').classList.contains('show')`), 'оверлей окончания партии показан');
const overText = await evaluate(`document.getElementById('overTitle').textContent + ' | ' + document.getElementById('overText').textContent`);
ok(/Победа|Поражение/.test(overText), 'итог партии отображается: ' + overText);

await evaluate(`document.getElementById('btn-review').click(), true`);
ok(await waitFor(`!document.getElementById('reviewCard').hidden`), 'панель разбора открылась');
const review1 = await evaluate(`document.getElementById('reviewPos').textContent`);
await evaluate(`document.getElementById('btn-prev').click(), true`);
const review2 = await evaluate(`document.getElementById('reviewPos').textContent`);
ok(review1 !== review2, 'шаги разбора переключают позицию: ' + review1 + ' → ' + review2);

/* скрытая информация в журнале: выживший защитник не должен называться */
async function fightLog(visibility, attacker, defender) {
  await evaluate(`(() => {
    const q = window.__junqi, S = q.S;
    q.newRound();
    S.phase = 'play';
    S.visibility = '${visibility}';
    S.mode = 'ai'; S.human = 'red'; S.aiSide = 'blue';
    S.busy = false;
    let id = 0;
    const mk = (side, type) => ({ id: ++id, side, type });
    S.game = { pieces: {
      [QI.idx(8, 1)]: mk('red', 'junqi'),
      [QI.idx(8, 3)]: mk('red', 'zhadan'),
      [QI.idx(7, 1)]: mk('red', '${attacker}'),
      [QI.idx(1, 1)]: mk('blue', 'junqi'),
      [QI.idx(2, 1)]: mk('blue', 'dilei'),
      [QI.idx(7, 2)]: mk('blue', '${defender}'),
    }, turn: 'red' };
    S.revealed = new Set(); S.notes = new Map(); S.fallen = { red: [], blue: [] };
    S.log = []; S.hist = []; S.states = [];
    S.initial = { pieces: { ...S.game.pieces }, turn: 'red' };
    S.sel = null; S.moves = [];
    q.render();
    document.querySelector('.cell[data-i="' + QI.idx(7, 1) + '"]').click();
    document.querySelector('.cell[data-i="' + QI.idx(7, 2) + '"]').click();
    return true;
  })()`);
  await sleep(600);
  return evaluate(`[...document.querySelectorAll('#log .e')].map(e => e.textContent).join(' | ')`);
}

const duelHidden = await fightLog('hidden', 'tuanzhang', 'siling');
ok(!duelHidden.includes('Главком'), 'выживший защитник не вскрывается: ' + duelHidden);

const duelOpen = await fightLog('open', 'tuanzhang', 'siling');
ok(duelOpen.includes('Главком'), 'в открытом режиме защитник назван: ' + duelOpen);

const duelDead = await fightLog('hidden', 'siling', 'paizhang');
ok(duelDead.includes('Лейтенант'), 'погибший защитник вскрывается: ' + duelDead);

const duelReferee = await fightLog('referee', 'siling', 'paizhang');
ok(!duelReferee.includes('Лейтенант'), 'в закрытом режиме погибший не вскрывается: ' + duelReferee);

/* ---------- каталог расстановок ---------- */
{
  // начинаем с чистой расстановки, чтобы предыдущие сценарии не влияли на позицию
  await evaluate(`window.__junqi.newRound(), true`);
  const catalog = await evaluate(`(() => {
    const sel = document.getElementById('setup');
    const opts = [...sel.querySelectorAll('option')].map(o => o.value);
    const groups = [...sel.querySelectorAll('optgroup')].map(g => g.label);
    return { count: opts.length, groups, hasVaried: opts.includes('varied'), hasMemory: opts.includes('memory') };
  })()`);
  eq(catalog.count, 16, 'в каталоге 16 вариантов расстановки');
  ok(catalog.groups.includes('Схемы') && catalog.groups.includes('Режимы'), 'варианты сгруппированы');
  ok(catalog.hasVaried && catalog.hasMemory, 'есть режимы «разнообразная» и «как в прошлой»');

  const validity = await evaluate(`(() => {
    const q = window.__junqi;
    const bad = [];
    for (const kind of q.REAL_TEMPLATES) {
      for (const side of ['red', 'blue']) {
        for (let k = 0; k < 10; k++) {
          let seed = k * 7919 + kind.length * 131 + (side === 'red' ? 1 : 2);
          const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
          const p = q.buildSetup(kind, side, rng);
          if (!q.isValidSetup(p, side)) { bad.push(kind + ':' + side); break; }
        }
      }
    }
    return bad;
  })()`);
  eq(validity, [], 'все схемы дают легальную расстановку: ' + JSON.stringify(validity));

  const desc = await evaluate(`(() => {
    const sel = document.getElementById('setup');
    sel.value = 'rail';
    sel.dispatchEvent(new Event('change'));
    return {
      text: document.getElementById('setupDesc').textContent,
      saved: localStorage.getItem('junqi.template'),
    };
  })()`);
  ok(/рельс/i.test(desc.text), 'описание схемы показывается: ' + desc.text);
  eq(desc.saved, 'rail', 'выбранная схема запоминается');

  await evaluate(`(() => {
    const sel = document.getElementById('setup');
    sel.value = 'random';
    sel.dispatchEvent(new Event('change'));
    return true;
  })()`);
}

/* ---------- код обмена ---------- */
{
  const roundtrip = await evaluate(`(() => {
    const q = window.__junqi;
    const p = q.placementOf('red');
    const code = q.setupCode(p, 'red');
    const parsed = q.parseSetupCode(code);
    const same = parsed && Object.keys(p).every(k => parsed.placement[k] === p[k]);
    return {
      code,
      len: code.length,
      same,
      parsedOk: !!parsed,
      count: Object.keys(p).length,
      types: [...new Set(Object.values(p))].sort(),
      short: q.parseSetupCode('ZQ1R000'),
      wrongSide: q.parseSetupCode(code.replace('ZQ1R', 'ZQ1B')),
    };
  })()`);
  eq(roundtrip.len, 29, 'длина кода');
  ok(/^ZQ1R[0-9ab]{25}$/.test(roundtrip.code), 'формат кода: ' + roundtrip.code);
  eq(roundtrip.same, true, 'код разбирается обратно в ту же расстановку: ' + JSON.stringify({ parsedOk: roundtrip.parsedOk, count: roundtrip.count, types: roundtrip.types, code: roundtrip.code }));
  eq(roundtrip.short, null, 'некорректный код отклоняется');
  eq(roundtrip.wrongSide, null, 'код с чужой стороной или битыми данными отклоняется');
}

/* ---------- свои расстановки ---------- */
{
  const saved = await evaluate(`(() => {
    const q = window.__junqi;
    document.getElementById('saveName').value = 'Тест-схема';
    document.getElementById('btn-save-setup').click();
    const list = JSON.parse(localStorage.getItem('junqi.saved') || '[]');
    const snapshot = JSON.stringify(q.placementOf('red'));
    q.applySetupToGame('mirror', 'red');
    const changed = JSON.stringify(q.placementOf('red')) !== snapshot;
    document.querySelector('#savedList button[data-apply="0"]').click();
    const after = JSON.stringify(q.placementOf('red'));
    return {
      count: list.length, name: list[0] && list[0].name, side: list[0] && list[0].side,
      changed, same: after === snapshot,
    };
  })()`);
  ok(saved.count >= 1, 'расстановка сохранена');
  eq(saved.name, 'Тест-схема', 'сохранена с именем');
  eq(saved.side, 'red', 'сохранена сторона');
  eq(saved.changed, true, 'схема сменила расстановку');
  eq(saved.same, true, 'сохранённая расстановка восстановлена точно');
}

/* ---------- режимы «разнообразная» и «как в прошлой», схемы ИИ ---------- */
{
  const memory = await evaluate(`(() => {
    const q = window.__junqi;
    q.newRound();
    q.startPlay();
    const first = q.placementOf('red');
    const sel = document.getElementById('setup');
    sel.value = 'memory';
    sel.dispatchEvent(new Event('change'));
    q.newRound();
    const again = q.placementOf('red');
    const same = Object.keys(first).every(k => again[k] === first[k]);
    return { same };
  })()`);
  eq(memory.same, true, 'режим «как в прошлой» повторяет расстановку');

  const ai = await evaluate(`(() => {
    const q = window.__junqi;
    const seen = new Set();
    for (let i = 0; i < 10; i++) { q.newRound(); seen.add(q.S.aiTemplate); }
    return [...seen];
  })()`);
  ok(ai.length >= 2, 'компьютер использует разные схемы: ' + ai.join(', '));
  ok(ai.every(t => t && t !== 'varied' && t !== 'memory'), 'схемы ИИ — реальные');
}

/* игра вдвоём за одним экраном: непрозрачная ширма, двухшаговая расстановка, смена перспективы */
{
  await evaluate(`(() => {
    document.getElementById('mode').value = 'duo';
    document.getElementById('visibility').value = 'hidden';
    document.getElementById('mode').dispatchEvent(new Event('change'));
    document.getElementById('btn-new').click();
    return true;
  })()`);
  ok(await waitFor(`document.getElementById('curtain').classList.contains('show')`), 'перед новой расстановкой показана ширма');

  const shield1 = await evaluate(`(() => {
    const app = document.querySelector('.app');
    const cur = document.getElementById('curtain');
    return {
      shielded: document.body.classList.contains('shielded'),
      appVisibility: getComputedStyle(app).visibility,
      curtainBg: getComputedStyle(cur).backgroundColor,
    };
  })()`);
  eq(shield1.shielded, true, 'игровой экран скрыт, пока ширма показана');
  eq(shield1.appVisibility, 'hidden', 'экран не просвечивает');
  ok(!shield1.curtainBg.startsWith('rgba') || /,\s*1\)$/.test(shield1.curtainBg),
    'ширма непрозрачная: ' + shield1.curtainBg);

  await evaluate(`document.getElementById('btn-curtain').click(), true`);
  ok(await waitFor(`!document.getElementById('curtain').classList.contains('show')`), 'ширма снята');
  ok(await waitFor(`document.querySelectorAll('.piece.blue').length === 0`), 'красный видит свои фигуры, чужие закрыты');

  const redSetup = await evaluate(`({ red: document.querySelectorAll('.piece.red').length, backs: document.querySelectorAll('.piece.back').length })`);
  ok(redSetup.red >= 25 && redSetup.backs >= 25, 'расстановка красных: свои открыты, чужие закрыты');

  // красные готовы → ширма → синий расставляет свои
  await evaluate(`document.getElementById('btn-start').click(), true`);
  ok(await waitFor(`document.getElementById('curtain').classList.contains('show')`), 'после расстановки красных показана ширма');
  eq(await evaluate(`document.body.classList.contains('shielded')`), true, 'доска скрыта на время передачи');
  await evaluate(`document.getElementById('btn-curtain').click(), true`);
  ok(await waitFor(`document.querySelectorAll('.piece.blue').length >= 20`), 'синий видит свои фигуры');
  ok((await evaluate(`document.getElementById('status').textContent`)).includes('синие'), 'статус сообщает, кто расставляет');
  eq(await evaluate(`document.querySelectorAll('.piece.red').length`), 0, 'красные фигуры для синего закрыты');

  // синие готовы → ширма → партия начинается с хода красных
  await evaluate(`document.getElementById('btn-start').click(), true`);
  ok(await waitFor(`document.getElementById('curtain').classList.contains('show')`), 'перед стартом партии показана ширма');
  await evaluate(`document.getElementById('btn-curtain').click(), true`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`), 'партия началась');
  ok(await waitFor(`document.querySelectorAll('.piece.red').length >= 20`), 'первыми видят красные');
  eq(await evaluate(`document.querySelectorAll('.piece.blue').length`), 0, 'синие фигуры для красного закрыты');

  // ход красного → ширма → только после «Готово» открывается перспектива синих
  await evaluate(`(async () => {
    const cells = [...document.querySelectorAll('.cell')];
    for (const c of cells) {
      const p = c.querySelector('.piece');
      if (!p || p.classList.contains('back')) continue;
      c.click();
      // выбираем мирный ход, чтобы проверить именно рубашку в повторе
      const t = document.querySelector('.cell .dot');
      if (t) { t.parentElement.click(); return true; }
      c.click();
    }
    return false;
  })()`);
  ok(await waitFor(`document.getElementById('curtain').classList.contains('show')`, 8000), 'после хода ширма показана');

  const beforeHandover = await evaluate(`(() => {
    const S = window.__junqi.S;
    return {
      turn: S.game.turn,
      shielded: document.body.classList.contains('shielded'),
      blueFaces: document.querySelectorAll('.piece.blue').length,
    };
  })()`);
  eq(beforeHandover.turn, 'blue', 'ход перешёл к синим');
  eq(beforeHandover.shielded, true, 'экран скрыт до нажатия «Готово»');
  eq(beforeHandover.blueFaces, 0, 'перспектива синих ещё не открыта');

  await evaluate(`document.getElementById('btn-curtain').click(), true`);
  // сразу после «Готово» должен проиграться повтор хода соперника
  const replay = await evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, 10));
    for (let i = 0; i < 300; i++) {
      const g = document.querySelector('.ghost');
      if (g) {
        return {
          found: true,
          back: g.classList.contains('back'),
          face: !!g.querySelector('.face, .sym'),
          hint: document.getElementById('hint').textContent,
          busy: window.__junqi.S.busy,
          hiddenDest: !!document.querySelector('.cell.replay-hidden'),
        };
      }
      await sleep(10);
    }
    return { found: false };
  })()`);
  ok(replay.found, 'повтор хода соперника показан анимацией');
  ok(replay.back && !replay.face, 'в скрытом режиме повторяется рубашка: ' + JSON.stringify(replay));
  ok(/^Соперник \(красные\): фигура [A-E]\d+ → [A-E]\d+/.test(replay.hint), 'подпись повтора: ' + replay.hint);
  ok(!/Главком|Генерал|Комдив|Сапёр|Мина|Бомба/.test(replay.hint), 'подпись не выдаёт звание закрытой фигуры');
  eq(replay.busy, true, 'ввод заблокирован на время повтора');

  ok(await waitFor(`document.querySelectorAll('.piece.blue').length >= 20`), 'после «Готово» синие видят свои фигуры');
  eq(await evaluate(`document.querySelectorAll('.piece.red').length`), 0, 'фигуры красных для синего закрыты');

  ok(await waitFor(`!window.__junqi.S.busy`, 6000), 'после повтора ввод разблокирован');
}

/* анимация хода не выдаёт закрытую фигуру соперника */
async function ghostOfAiMove(visibility) {
  return evaluate(`(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, 10));
    const q = window.__junqi, S = q.S;
    q.newRound();
    S.phase = 'play';
    S.mode = 'ai';
    S.visibility = '${visibility}';
    S.human = 'red'; S.aiSide = 'blue';
    S.busy = false;
    let id = 0;
    const mk = (side, type) => ({ id: ++id, side, type });
    S.game = { pieces: {
      [QI.idx(12, 2)]: mk('red', 'junqi'),
      [QI.idx(12, 1)]: mk('red', 'dilei'),
      [QI.idx(9, 1)]: mk('red', 'tuanzhang'),
      [QI.idx(1, 2)]: mk('blue', 'junqi'),
      [QI.idx(1, 1)]: mk('blue', 'dilei'),
      [QI.idx(7, 1)]: mk('blue', 'siling'),
    }, turn: 'blue' };
    S.revealed = new Set(); S.notes = new Map(); S.fallen = { red: [], blue: [] };
    S.log = []; S.hist = []; S.states = [];
    S.initial = { pieces: { ...S.game.pieces }, turn: 'blue' };
    S.sel = null; S.moves = [];
    q.render();
    // дожидаемся конца предыдущей анимации, если она ещё идёт
    for (let i = 0; i < 100 && document.querySelector('.ghost'); i++) await sleep(20);
    q.scheduleAi();
    for (let i = 0; i < 400; i++) {
      const g = document.querySelector('.ghost');
      if (g) {
        return {
          found: true,
          back: g.classList.contains('back'),
          backMark: !!g.querySelector('.back-mark'),
          face: !!g.querySelector('.face, .sym'),
          cls: g.className,
        };
      }
      await sleep(10);
    }
    return { found: false };
  })()`);
}

{
  const hiddenGhost = await ghostOfAiMove('hidden');
  ok(hiddenGhost.found, 'анимация хода компьютера найдена');
  ok(hiddenGhost.back, 'в скрытом режиме летит рубашка: ' + hiddenGhost.cls);
  ok(hiddenGhost.backMark, 'у рубашки есть эмблема');
  ok(!hiddenGhost.face, 'лицо закрытой фигуры не появляется');

  const openGhost = await ghostOfAiMove('open');
  ok(openGhost.found, 'анимация в открытом режиме найдена');
  ok(!openGhost.back, 'в открытом режиме летит лицо');
  ok(openGhost.face, 'у открытой фигуры видны цифры или значки');
}

/* никаких ошибок на странице */
eq(pageErrors.length, 0, 'ошибок JS нет: ' + JSON.stringify(pageErrors.slice(0, 2)));

/* скриншот светлой темы и разбора — второй превью-кадр */
{
  const shot = await cdpSend('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(ROOT, 'preview-light.png'), Buffer.from(shot.data, 'base64'));
}

try { await cdpSend('Browser.close'); } catch { /* закрыт */ }
try { child.kill(); } catch { /* мёртв */ }
await sleep(200);
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* профиль удалится позже */ }
console.log(`OK: ${checks} проверок пройдено`);
