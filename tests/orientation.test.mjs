// Сетевая доска: синий по умолчанию видит свои фигуры снизу (180°), красный — как раньше.
// Запуск: node tests/orientation.test.mjs

import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

const port = 8123 + Math.floor(Math.random() * 500);
const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(port), DB_FILE: ':memory:' },
  stdio: 'ignore',
});

let up = false;
for (let i = 0; i < 100 && !up; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    up = res.ok;
  } catch { /* ещё поднимается */ }
  if (!up) await new Promise(r => setTimeout(r, 100));
}
ok(up, 'сервер поднялся');

const readBoard = `(() => {
  const text = id => [...document.querySelectorAll('#' + id + ' span')].map(s => s.textContent).join('');
  return {
    top: text('coordsTop'), bottom: text('coordsBottom'),
    left: text('coordsLeft'), right: text('coordsRight'),
    first: document.querySelector('.cell')?.dataset.i,
    barHidden: document.getElementById('boardViewBar').hidden,
    note: document.getElementById('boardViewNote').textContent,
    noteHidden: document.getElementById('boardViewNote').hidden,
    button: document.getElementById('btn-board-view').textContent,
  };
})()`;

const makeMove = `(() => {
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
})()`;

const page1 = await launch({ width: 900, height: 1000, url: `http://127.0.0.1:${port}/app.html?lang=ru` });
let page2 = null;
try {
  await page1.evaluate(`(() => {
    document.getElementById('name').value = 'Тестер';
    document.getElementById('btn-create').click();
    return true;
  })()`);
  ok(await page1.waitFor(`!!document.getElementById('roomLink').value`, 8000), 'комната создана');
  const link = await page1.evaluate(`document.getElementById('roomLink').value`);

  page2 = await launch({ width: 900, height: 900, url: `${link}&lang=ru` });
  ok(await page1.waitFor(`document.querySelectorAll('.piece').length >= 40`, 10000),
    'первый игрок видит партию');
  ok(await page2.waitFor(`document.querySelectorAll('.piece').length >= 40`, 10000),
    'второй игрок видит партию');

  const red = await page1.evaluate(readBoard);
  eq(red.top, 'ABCDE', 'красный: координаты сверху');
  eq(red.bottom, 'ABCDE', 'красный: координаты снизу');
  eq(red.left + red.right, '123456789101112123456789101112', 'красный: строки 1→12');
  eq(red.first, '0', 'красный: первая клетка — A1');
  eq(red.barHidden, true, 'красному переключатель ориентации не показан');

  const blue = await page2.evaluate(readBoard);
  eq(blue.first, '59', 'синий: первая клетка — E12');
  eq(blue.top, 'EDCBA', 'синий: буквы развёрнуты');
  eq(blue.bottom, 'EDCBA', 'синий: буквы снизу развёрнуты');
  eq(blue.left + blue.right, '121110987654321121110987654321', 'синий: строки 12→1');
  eq(blue.barHidden, false, 'синему показан переключатель');
  eq(blue.noteHidden, false, 'синему показан индикатор разворота');
  ok(blue.note.includes('180'), 'индикатор говорит о 180°: ' + blue.note);
  eq(blue.button, 'Красные внизу', 'кнопка возврата к фиксированному виду');

  await page2.evaluate(`document.getElementById('btn-board-view').click(), true`);
  await page2.sleep(150);
  const fixed = await page2.evaluate(`${readBoard}`);
  eq(fixed.first, '0', 'после кнопки первая клетка — A1');
  eq(fixed.top, 'ABCDE', 'после кнопки буквы обычные');
  eq(fixed.left, '123456789101112', 'после кнопки строки 1→12');
  eq(fixed.noteHidden, true, 'индикатор скрыт в обычном виде');
  eq(fixed.button, 'Мои фигуры снизу', 'кнопка возвращает разворот');
  eq(await page2.evaluate(`localStorage.getItem('junqi.boardView')`), 'fixed', 'выбор сохранён');

  await page2.evaluate(`document.getElementById('btn-board-view').click(), true`);
  await page2.sleep(150);
  const own = await page2.evaluate(`${readBoard}`);
  eq(own.first, '59', 'обратно: первая клетка — E12');
  eq(own.noteHidden, false, 'индикатор снова виден');
  eq(await page2.evaluate(`localStorage.getItem('junqi.boardView')`), 'own', 'выбор «мои снизу» сохранён');

  // Красный делает ход, затем синий кликает по своей фигуре на развёрнутой доске.
  ok(await page1.waitFor(`document.getElementById('status').textContent.includes('Ваш ход')`, 8000),
    'у красного свой ход');
  const redMove = await page1.evaluate(makeMove);
  ok(redMove.from !== null, 'красный сделал ход');
  ok(await page2.waitFor(`document.getElementById('status').textContent.includes('Ваш ход')`, 10000),
    'после хода красного ход синего');
  const blueMove = await page2.evaluate(makeMove);
  ok(blueMove.from !== null, 'синий сделал ход на развёрнутой доске');
  ok(Number(blueMove.from) < 30, 'ход синего выбран из его половины: ' + blueMove.from);
  ok(await page1.waitFor(`document.querySelectorAll('.cell.last-from, .cell.last-to').length === 2`, 10000),
    'ход синего дошёл до соперника');
  const redAfter = await page1.evaluate(readBoard);
  eq(redAfter.first, '0', 'красная доска не развернулась после хода синего');
  eq(redAfter.top, 'ABCDE', 'координаты красного не изменились');

  // Сохранённый фиксированный вид переживает перезагрузку синего.
  await page2.evaluate(`document.getElementById('btn-board-view').click(), true`);
  await page2.sleep(150);
  eq(await page2.evaluate(`localStorage.getItem('junqi.boardView')`), 'fixed', 'фиксированный вид сохранён');
  await page2.send('Page.reload');
  await page2.sleep(800);
  ok(await page2.waitFor(`document.querySelectorAll('.piece').length >= 40`, 12000),
    'синий вернулся после перезагрузки');
  const reloaded = await page2.evaluate(`${readBoard}`);
  eq(reloaded.first, '0', 'после перезагрузки доска осталась обычной');
  eq(reloaded.top, 'ABCDE', 'после перезагрузки координаты обычные');
  eq(reloaded.noteHidden, true, 'после перезагрузки индикатор скрыт');
  eq(reloaded.button, 'Мои фигуры снизу', 'после перезагрузки можно вернуть разворот');
} finally {
  try { if (page2) await page2.close(); } catch { /* уже закрыт */ }
  try { await page1.close(); } catch { /* уже закрыт */ }
  try { server.kill(); } catch { /* уже мёртв */ }
}

console.log(`OK: ${checks} проверок пройдено`);
