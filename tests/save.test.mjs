// Сохранение и восстановление незаконченной автономной партии.
// Запуск: node tests/save.test.mjs

import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file:///' + path.join(ROOT, 'junqi.html').replace(/\\/g, '/') + '?lang=ru';

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

const page = await launch({ width: 1100, height: 900, url: PAGE });
const { evaluate, waitFor, sleep, send } = page;

const POSITION = `(() => {
  const S = window.__junqi.S;
  const out = [];
  for (const k of Object.keys(S.game.pieces).sort((a, b) => a - b)) {
    const p = S.game.pieces[k];
    out.push(k + ':' + p.side + ':' + (p.type || '?') + ':' + p.id);
  }
  return out.join('|');
})()`;

const humanMove = `(async () => {
  const cells = [...document.querySelectorAll('.cell')];
  for (const c of cells) {
    const p = c.querySelector('.piece');
    if (!p || p.classList.contains('back')) continue;
    c.click();
    const dot = document.querySelector('.cell .dot');
    if (dot) { dot.parentElement.click(); return true; }
    c.click();
  }
  return false;
})()`;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница загрузилась');
  await evaluate(`localStorage.removeItem('junqi.save'), true`);
  await send('Page.reload');
  await sleep(700);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница перезагрузилась');

  // 1. начать партию и сделать два хода (человек + ответ ИИ)
  await evaluate(`(() => {
    document.getElementById('level').value = 'easy';
    document.getElementById('level').dispatchEvent(new Event('change'));
    document.getElementById('btn-start').click();
    return true;
  })()`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 8000), 'партия началась');

  ok(await evaluate(humanMove), 'первый ход человека');
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000), 'ИИ ответил');
  ok(await evaluate(humanMove), 'второй ход человека');
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000), 'ИИ ответил снова');

  const before = await evaluate(`({ position: ${POSITION}, pieces: Object.keys(window.__junqi.S.game.pieces).length, turn: window.__junqi.S.game.turn, moves: window.__junqi.S.hist.length, phase: window.__junqi.S.phase })`);
  const saved = await evaluate(`(() => {
    const raw = localStorage.getItem('junqi.save');
    if (!raw) return null;
    const d = JSON.parse(raw);
    return {
      v: d.v,
      pieces: Object.keys(d.game.pieces).length,
      turn: d.game.turn,
      visibility: d.visibility,
      flagReveal: d.game.flagReveal,
      flagShown: d.game.flagShown,
      log: d.log.length,
      states: (d.states || []).length,
    };
  })()`);
  ok(!!saved, 'партия сохранена в localStorage');
  eq(saved.v, 2, 'версия сохранения');
  eq(saved.pieces, before.pieces, 'в сохранении все фигуры текущей позиции');
  eq(saved.turn, before.turn, 'сохранён тот же ход');
  eq(saved.visibility, 'referee', 'по умолчанию сохраняется закрытый режим');
  eq(saved.flagReveal, true, 'в новой партии включено раскрытие флага');
  eq(saved.flagShown, { red: false, blue: false }, 'флаги ещё не раскрыты');
  ok(saved.log > 0, 'сохранён журнал: ' + saved.log);
  ok(saved.states > 0, 'сохранена история для разбора: ' + saved.states);

  // 2. перезагрузка — позиция восстанавливается
  await send('Page.reload');
  await sleep(800);
  ok(await waitFor(`window.__junqi.S && window.__junqi.S.phase === 'play'`, 10000), 'после перезагрузки снова идёт партия');
  const after = await evaluate(`({ position: ${POSITION}, turn: window.__junqi.S.game.turn, phase: window.__junqi.S.phase })`);
  eq(after.position, before.position, 'позиция восстановлена полностью');
  eq(after.turn, before.turn, 'очередь хода восстановлена');
  eq(await evaluate(`document.getElementById('visibility').value`), 'referee', 'режим восстановлен в селекте');
  eq(await evaluate(`window.__junqi.S.game.flagReveal`), true, 'правило флага восстановлено');
  const logText = await evaluate(`document.getElementById('log').textContent`);
  ok(/восстановлена/i.test(logText), 'в журнале есть сообщение о восстановлении');

  // 3. партия продолжается: ход человека и ответ ИИ
  ok(await evaluate(humanMove), 'после восстановления можно ходить');
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000), 'ИИ отвечает в восстановленной партии');

  // 3а. сохранение версии 1 (до правила флага) доигрывается по старым правилам
  await evaluate(`(() => {
    window.__junqi.S.phase = 'setup'; // не даём pagehide перезаписать сохранение
    const d = JSON.parse(localStorage.getItem('junqi.save'));
    d.v = 1;
    delete d.game.flagReveal;
    delete d.game.flagShown;
    for (const st of d.states || []) { delete st.flagReveal; delete st.flagShown; }
    if (d.initial) { delete d.initial.flagReveal; delete d.initial.flagShown; }
    localStorage.setItem('junqi.save', JSON.stringify(d));
    return true;
  })()`);
  await send('Page.reload');
  await sleep(800);
  ok(await waitFor(`window.__junqi.S && window.__junqi.S.phase === 'play'`, 10000), 'старое сохранение открылось');
  eq(await evaluate(`window.__junqi.S.game.flagReveal`), false, 'старая партия играет без раскрытия флага');
  eq(await evaluate(`window.__junqi.S.game.flagShown`), { red: false, blue: false }, 'флаги старой партии скрыты');

  // 4. новая партия очищает сохранение
  await evaluate(`document.getElementById('btn-new').click(), true`);
  await sleep(400);
  eq(await evaluate(`localStorage.getItem('junqi.save')`), null, 'новая партия удаляет сохранение');
  eq(await evaluate(`window.__junqi.S.phase`), 'setup', 'после «Новой партии» — расстановка');

  // 5. битое сохранение игнорируется
  await evaluate(`(() => {
    localStorage.setItem('junqi.save', JSON.stringify({
      v: 1, game: { pieces: { 0: { id: 1, side: 'red', type: 'junqi' } }, turn: 'red' },
      notes: [], revealed: [], fallen: { red: [], blue: [] },
    }));
    return true;
  })()`);
  await send('Page.reload');
  await sleep(800);
  ok(await waitFor(`window.__junqi.S && window.__junqi.S.phase === 'setup'`, 10000), 'битое сохранение не ломает запуск');
  eq(await evaluate(`localStorage.getItem('junqi.save')`), null, 'битое сохранение удалено');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
