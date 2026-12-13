// Правило раскрытия флага: гибель главкома показывает его флаг.
// Запуск: node tests/flag.test.mjs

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
const { evaluate, sleep, waitFor } = page;

// позиция: красная бомба бьёт синего главкома, синий флаг в ставке
const SETUP = `(() => {
  const q = window.__junqi, S = q.S;
  q.newRound();
  S.phase = 'play';
  S.mode = 'ai'; S.human = 'red'; S.aiSide = 'blue';
  S.visibility = 'referee';
  S.busy = false;
  let id = 0;
  const mk = (side, type) => ({ id: ++id, side, type });
  S.game = {
    pieces: {
      [QI.idx(12, 2)]: mk('red', 'junqi'),
      [QI.idx(12, 1)]: mk('red', 'dilei'),
      [QI.idx(7, 1)]: mk('red', 'zhadan'),
      [QI.idx(10, 2)]: mk('red', 'paizhang'),
      [QI.idx(1, 2)]: mk('blue', 'junqi'),
      [QI.idx(1, 1)]: mk('blue', 'dilei'),
      [QI.idx(7, 2)]: mk('blue', 'siling'),
      [QI.idx(2, 2)]: mk('blue', 'paizhang'),
    },
    turn: 'red',
    flagShown: { red: false, blue: false },
    flagReveal: true,
  };
  S.revealed = new Set(); S.notes = new Map(); S.fallen = { red: [], blue: [] };
  S.log = []; S.hist = []; S.states = [];
  S.initial = { pieces: { ...S.game.pieces }, turn: 'red', flagShown: { red: false, blue: false }, flagReveal: true };
  S.sel = null; S.moves = []; S.lastMove = null; S.lastMoveInfo = null;
  q.render();
  return true;
})()`;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница загрузилась');

  // 1. закрытый режим: до боя флаг скрыт
  await evaluate(SETUP);
  await sleep(150);
  eq(await evaluate(`(() => { const p = document.querySelector('.cell[data-i="' + QI.idx(1, 2) + '"] .piece'); return !!p && p.classList.contains('back'); })()`), true, 'до боя флаг закрыт');

  // бомба красных бьёт главкома синих
  await evaluate(`(() => {
    document.querySelector('.cell[data-i="' + QI.idx(7, 1) + '"]').click();
    document.querySelector('.cell[data-i="' + QI.idx(7, 2) + '"]').click();
    window.__junqi.S.aiSide = 'red'; // не даём ИИ ответить и изменить позицию
    return true;
  })()`);
  await sleep(900);
  const after = await evaluate(`(() => {
    const S = window.__junqi.S;
    const flagCell = document.querySelector('.cell[data-i="' + QI.idx(1, 2) + '"] .piece');
    return {
      flagShown: S.game.flagShown,
      flagVisible: !!flagCell && !flagCell.classList.contains('back'),
      flagTitle: flagCell ? flagCell.getAttribute('title') || '' : '',
      flagFace: flagCell ? !!flagCell.querySelector('.sym svg, .face svg') : false,
      otherHidden: !!document.querySelector('.cell[data-i="' + QI.idx(2, 2) + '"] .piece.back'),
      log: [...document.querySelectorAll('#log .e')].map(e => e.textContent).join(' | '),
    };
  })()`);
  eq(after.flagShown, { red: false, blue: true }, 'раскрыт только флаг погибшего главкома');
  eq(after.flagVisible, true, 'флаг синих стал виден');
  ok(after.flagFace && /Флаг|flag/i.test(after.flagTitle), 'в ставке виден флаг: ' + after.flagTitle);
  eq(after.otherHidden, true, 'остальные фигуры синих скрыты: ' + JSON.stringify(after));
  ok(/синих.*флаг раскрыт/i.test(after.log), 'в журнале есть сообщение о раскрытии: ' + after.log);

  // 2. взаимная гибель главкомов раскрывает оба флага
  await evaluate(SETUP);
  await evaluate(`(() => {
    const S = window.__junqi.S;
    S.game.pieces[QI.idx(7, 1)] = { id: 90, side: 'red', type: 'siling' };
    S.initial.pieces[QI.idx(7, 1)] = { id: 90, side: 'red', type: 'siling' };
    window.__junqi.render();
    document.querySelector('.cell[data-i="' + QI.idx(7, 1) + '"]').click();
    document.querySelector('.cell[data-i="' + QI.idx(7, 2) + '"]').click();
    window.__junqi.S.aiSide = 'red';
    return true;
  })()`);
  await sleep(900);
  const both = await evaluate(`(() => {
    const S = window.__junqi.S;
    const vis = i => { const p = document.querySelector('.cell[data-i="' + i + '"] .piece'); return !!p && !p.classList.contains('back'); };
    return { shown: S.game.flagShown, redFlag: vis(QI.idx(12, 2)), blueFlag: vis(QI.idx(1, 2)) };
  })()`);
  eq(both.shown, { red: true, blue: true }, 'оба флага раскрыты');
  eq(both.redFlag, true, 'флаг красных виден');
  eq(both.blueFlag, true, 'флаг синих виден');

  // 3. полуоткрытый режим: флаг тоже раскрывается
  await evaluate(SETUP);
  await evaluate(`(() => { window.__junqi.S.visibility = 'hidden'; window.__junqi.render(); return true; })()`);
  await evaluate(`(() => {
    document.querySelector('.cell[data-i="' + QI.idx(7, 1) + '"]').click();
    document.querySelector('.cell[data-i="' + QI.idx(7, 2) + '"]').click();
    window.__junqi.S.aiSide = 'red';
    return true;
  })()`);
  await sleep(900);
  eq(await evaluate(`window.__junqi.S.game.flagShown.blue`), true, 'в полуоткрытом режиме флаг раскрыт');

  // 4. раскрытие сохраняется вместе с партией
  await evaluate(`window.__junqi.saveGame(), true`);
  const saved = await evaluate(`(() => {
    const d = JSON.parse(localStorage.getItem('junqi.save'));
    return { v: d.v, shown: d.game.flagShown, reveal: d.game.flagReveal };
  })()`);
  eq(saved.v, 2, 'новая версия сохранения');
  eq(saved.shown, { red: false, blue: true }, 'раскрытие флага в сохранении');
  eq(saved.reveal, true, 'правило флага в сохранении');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
