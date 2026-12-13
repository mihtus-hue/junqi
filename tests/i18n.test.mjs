// Русский и английский интерфейс автономной игры.
// Запуск: node tests/i18n.test.mjs

import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file:///' + path.join(ROOT, 'junqi.html').replace(/\\/g, '/');

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

const page = await launch({ width: 1200, height: 1000, url: PAGE });
try {
  const { evaluate, waitFor, sleep } = page;
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница загрузилась');

  const ru = await evaluate(`({
    lang: document.documentElement.lang,
    title: document.title,
    status: document.getElementById('status').textContent,
    start: document.getElementById('btn-start').textContent,
    legend: document.getElementById('legend').textContent,
    desc: document.getElementById('setupDesc').textContent,
    langBtn: document.getElementById('btn-lang').textContent,
  })`);
  eq(ru.lang, 'ru', 'по умолчанию русский');
  ok(/Цзюньци/.test(ru.title), 'заголовок на русском');
  ok(/Расстановка/.test(ru.status), 'статус на русском: ' + ru.status);
  eq(ru.start, 'Начать партию', 'кнопка на русском');
  ok(/Главком/.test(ru.legend), 'таблица званий на русском');
  ok(/Жеребьёвка|Мины|Сильные/.test(ru.desc), 'описание схемы на русском');
  eq(ru.langBtn, 'EN', 'кнопка предлагает английский');

  await evaluate(`document.getElementById('btn-lang').click(), true`);
  await sleep(250);
  const en = await evaluate(`({
    lang: document.documentElement.lang,
    title: document.title,
    status: document.getElementById('status').textContent,
    start: document.getElementById('btn-start').textContent,
    legend: document.getElementById('legend').textContent,
    desc: document.getElementById('setupDesc').textContent,
    langBtn: document.getElementById('btn-lang').textContent,
    subtitle: document.getElementById('subtitle').textContent,
    rules: document.querySelector('details.rules summary').textContent,
    stored: localStorage.getItem('junqi.lang'),
    setupOptions: [...document.querySelectorAll('#setup option')].slice(0, 2).map(o => o.textContent),
  })`);
  eq(en.lang, 'en', 'язык документа переключился');
  ok(/Junqi/.test(en.title), 'заголовок на английском: ' + en.title);
  ok(/Setup/.test(en.status), 'статус на английском: ' + en.status);
  eq(en.start, 'Start game', 'кнопка на английском');
  ok(/Field Marshal/.test(en.legend), 'таблица званий на английском');
  ok(en.desc.length > 10 && !/[А-Яа-яЁё]/.test(en.desc), 'описание схемы на английском: ' + en.desc);
  eq(en.langBtn, 'RU', 'кнопка предлагает вернуть русский');
  ok(/hidden/.test(en.subtitle), 'подзаголовок на английском: ' + en.subtitle);
  eq(en.rules, 'Rules and modes', 'раздел правил переведён');
  eq(en.stored, 'en', 'выбор языка запомнен');
  ok(en.setupOptions.every(t => !/[А-Яа-яЁё]/.test(t)), 'варианты расстановки без кириллицы: ' + en.setupOptions.join(', '));

  // перезагрузка сохраняет английский
  await page.send('Page.reload');
  await sleep(800);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница перезагрузилась');
  const afterReload = await evaluate(`({
    lang: document.documentElement.lang,
    start: document.getElementById('btn-start').textContent,
    langBtn: document.getElementById('btn-lang').textContent,
  })`);
  eq(afterReload.lang, 'en', 'после перезагрузки язык сохранился');
  eq(afterReload.start, 'Start game', 'кнопка осталась английской');

  // ссылка ?lang=en сразу открывает английский
  await page.send('Page.navigate', { url: PAGE + '?lang=en&x=1' });
  await sleep(800);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница открылась по ссылке');
  const byUrl = await evaluate(`({ lang: document.documentElement.lang, start: document.getElementById('btn-start').textContent })`);
  eq(byUrl.lang, 'en', 'параметр lang=en включает английский');
  eq(byUrl.start, 'Start game', 'кнопка на английском по ссылке');

  // и обратно
  await evaluate(`document.getElementById('btn-lang').click(), true`);
  await sleep(250);
  const back = await evaluate(`({
    lang: document.documentElement.lang,
    start: document.getElementById('btn-start').textContent,
    stored: localStorage.getItem('junqi.lang'),
  })`);
  eq(back.lang, 'ru', 'вернулись на русский');
  eq(back.start, 'Начать партию', 'кнопка снова русская');
  eq(back.stored, 'ru', 'выбор сохранён');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
