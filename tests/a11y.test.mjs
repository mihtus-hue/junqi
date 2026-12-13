// Базовая доступность автономного интерфейса: роли, подписи, клавиатура.
// Запуск: node tests/a11y.test.mjs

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
const { evaluate, waitFor } = page;

try {
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 10000), 'страница загрузилась');

  const meta = await evaluate(`({
    lang: document.documentElement.lang,
    title: document.title,
    status: (() => { const s = document.getElementById('status'); return { role: s.getAttribute('role'), live: s.getAttribute('aria-live') }; })(),
    log: (() => { const l = document.getElementById('log'); return { role: l.getAttribute('role'), live: l.getAttribute('aria-live') }; })(),
    headings: [...document.querySelectorAll('h1,h2,h3')].map(h => h.textContent.trim()).filter(Boolean).length,
  })`);
  eq(meta.lang, 'ru', 'у документа задан язык');
  ok(meta.title.length > 3, 'есть заголовок документа');
  eq(meta.status.role, 'status', 'статус — role=status');
  eq(meta.status.live, 'polite', 'статус озвучивается вежливо');
  eq(meta.log.role, 'log', 'журнал — role=log');
  ok(meta.headings >= 2, 'есть структура заголовков: ' + meta.headings);

  const cells = await evaluate(`(() => {
    const list = [...document.querySelectorAll('.cell')];
    return {
      count: list.length,
      focusable: list.filter(c => c.tabIndex === 0).length,
      buttons: list.filter(c => c.getAttribute('role') === 'button').length,
      labeled: list.filter(c => (c.getAttribute('aria-label') || '').length > 0).length,
      sample: list.slice(0, 3).map(c => c.getAttribute('aria-label')),
    };
  })()`);
  eq(cells.count, 60, 'на доске 60 клеток');
  eq(cells.focusable, 60, 'все клетки доступны с клавиатуры');
  eq(cells.buttons, 60, 'у клеток роль button');
  eq(cells.labeled, 60, 'у всех клеток есть подпись: ' + cells.sample.join(' | '));

  // подпись не выдаёт скрытое звание
  const hidden = await evaluate(`(() => {
    const back = document.querySelector('.cell .piece.back');
    const cell = back ? back.closest('.cell') : null;
    return cell ? cell.getAttribute('aria-label') : '';
  })()`);
  ok(/закрытая фигура/i.test(hidden), 'скрытая фигура подписана без звания: ' + hidden);

  // клавиатура: Enter на своей фигуре выбирает её (фокус проверяем до перерисовки)
  const keyboard = await evaluate(`(() => {
    const S = window.__junqi.S;
    S.phase = 'play';
    S.moves = [];
    S.sel = null;
    const cells = [...document.querySelectorAll('.cell')];
    for (const c of cells) {
      const p = c.querySelector('.piece');
      if (!p || p.classList.contains('back')) continue;
      const i = Number(c.dataset.i);
      c.focus();
      const focused = document.activeElement === c;
      c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return { sel: S.sel, index: i, focused };
    }
    return { sel: null };
  })()`);
  ok(keyboard.sel != null, 'Enter выбирает фигуру: ' + JSON.stringify(keyboard));
  eq(keyboard.focused, true, 'клетка получает фокус');

  // у всех видимых кнопок и полей есть доступное имя
  const names = await evaluate(`(() => {
    const visible = el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
    const buttons = [...document.querySelectorAll('button')].filter(visible);
    const badButtons = buttons.filter(b => !(b.textContent.trim() || b.getAttribute('aria-label') || b.getAttribute('title')));
    const fields = [...document.querySelectorAll('select,input')].filter(visible);
    const badFields = fields.filter(f => {
      if (f.getAttribute('aria-label') || f.getAttribute('title')) return false;
      if (f.id && document.querySelector('label[for="' + f.id + '"]')) return false;
      return !f.closest('label');
    });
    return {
      buttons: buttons.length,
      badButtons: badButtons.map(b => b.id || b.textContent.trim()),
      fields: fields.length,
      badFields: badFields.map(f => f.id || f.className),
    };
  })()`);
  ok(names.buttons > 5, 'видимых кнопок: ' + names.buttons);
  eq(names.badButtons, [], 'у всех кнопок есть доступное имя');
  eq(names.badFields, [], 'у всех полей есть подпись: ' + JSON.stringify(names.badFields));

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
