// ИИ в Web Worker: интерфейс не замирает, ход эксперта доходит до доски.
// Запуск: node tests/ai-worker.test.mjs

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
try {
  const { evaluate, waitFor, sleep } = page;
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница загрузилась');

  const src = await evaluate(`(() => {
    const n = document.getElementById('aiWorkerSrc');
    const t = n ? n.textContent : '';
    return { len: t.length, hasEngine: t.indexOf('__engine') >= 0, hasAI: t.indexOf('function chooseMove') >= 0 };
  })()`);
  ok(src.len > 10000, 'исходник воркера встроен: ' + src.len + ' символов');
  eq(src.hasEngine, true, 'в воркере есть движок и ИИ');

  await evaluate(`(() => {
    const l = document.getElementById('level');
    l.value = 'expert';
    l.dispatchEvent(new Event('change'));
    document.getElementById('btn-start').click();
    return true;
  })()`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 8000), 'партия началась');
  ok(await evaluate(`document.getElementById('level').disabled`), 'уровень нельзя менять во время партии');

  const moved = await evaluate(`(async () => {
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
  })()`);
  ok(moved, 'ход человека сделан');

  const frame = await evaluate(`(async () => {
    const S = window.__junqi.S;
    const t0 = performance.now();
    while (!S.busy && performance.now() - t0 < 3000) await new Promise(r => setTimeout(r, 5));
    if (!S.busy) return { busySeen: false };
    let maxGap = 0, frames = 0, last = performance.now();
    const start = performance.now();
    while (S.busy && performance.now() - start < 8000) {
      await new Promise(r => requestAnimationFrame(r));
      const t = performance.now();
      if (t - last > maxGap) maxGap = t - last;
      last = t;
      frames++;
    }
    return {
      busySeen: true,
      maxGap: Math.round(maxGap),
      frames,
      thinkMs: Math.round(performance.now() - start),
      worker: !!window.__aiWorkerReady,
    };
  })()`);
  eq(frame.busySeen, true, 'ИИ думал (busy)');
  eq(frame.worker, true, 'использован Web Worker');
  ok(frame.maxGap < 120, 'интерфейс не замирал: максимальный кадр ' + frame.maxGap + ' мс');
  ok(frame.frames > 20, 'кадры шли во время размышления: ' + frame.frames);
  ok(frame.thinkMs < 3000, 'эксперт ответил за ' + frame.thinkMs + ' мс');

  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000),
    'ИИ сделал ход, очередь вернулась человеку');

  // гонка: начать новую партию, пока ИИ думает над старой
  await evaluate(`(async () => {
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
  })()`);
  ok(await waitFor(`window.__junqi.S.busy`, 3000), 'ИИ начал думать над ходом');
  const genBefore = await evaluate(`window.__junqi.S.gameId`);
  await evaluate(`document.getElementById('btn-new').click(), true`);
  await sleep(2000);
  const race = await evaluate(`(() => {
    const S = window.__junqi.S;
    return {
      phase: S.phase,
      gameId: S.gameId,
      moves: S.hist.length,
      pieces: Object.keys(S.game.pieces).length,
      busy: S.busy,
    };
  })()`);
  ok(race.gameId > genBefore, 'новая партия сменила поколение: ' + genBefore + ' -> ' + race.gameId);
  eq(race.phase, 'setup', 'после «Новой партии» снова расстановка');
  eq(race.moves, 0, 'устаревший ход ИИ не применён к новой партии: ' + JSON.stringify(race));
  eq(race.pieces, 50, 'в новой партии 50 фигур');
  eq(race.busy, false, 'ожидание ИИ сброшено');

  // запасной путь без Worker: ход всё равно должен появиться
  await page.send('Page.reload');
  await sleep(900);
  await evaluate(`(() => {
    window.Worker = undefined;
    document.getElementById('level').value = 'medium';
    document.getElementById('level').dispatchEvent(new Event('change'));
    document.getElementById('btn-start').click();
    return true;
  })()`);
  await sleep(1200);
  const moved2 = await evaluate(`(async () => {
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
  })()`);
  ok(moved2, 'вторая партия: ход человека сделан');
  ok(await waitFor(`window.__junqi.S.game.turn === 'red' && !window.__junqi.S.busy`, 8000),
    'без Worker ИИ отвечает в основном потоке');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
