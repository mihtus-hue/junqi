// Русский и английский интерфейс автономной игры.
// Запуск: node tests/i18n.test.mjs

import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'file:///' + path.join(ROOT, 'junqi.html').replace(/\\/g, '/');
const PAGE = BASE + '?lang=ru';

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
    sel: document.getElementById('langSel').value,
    modeLabel: document.querySelector('#visibility').closest('label').querySelector('span').textContent,
    mode: document.getElementById('visibility').value,
    modes: [...document.querySelectorAll('#visibility option')].map(o => o.value + ':' + o.textContent),
    modeDesc: document.getElementById('modeDesc').textContent,
  })`);
  eq(ru.lang, 'ru', 'по умолчанию русский');
  ok(/Цзюньци/.test(ru.title), 'заголовок на русском');
  ok(/Расстановка/.test(ru.status), 'статус на русском: ' + ru.status);
  eq(ru.start, 'Начать партию', 'кнопка на русском');
  ok(/Главком/.test(ru.legend), 'таблица званий на русском');
  ok(/Жеребьёвка|Мины|Сильные/.test(ru.desc), 'описание схемы на русском');
  eq(ru.sel, 'ru', 'переключатель показывает русский');
  eq(ru.modeLabel, 'Режим игры', 'настройка называется «Режим игры»');
  eq(ru.mode, 'referee', 'по умолчанию включена «Закрытая»');
  eq(ru.modes, ['open:Открытая', 'hidden:Полуоткрытая', 'referee:Закрытая'], 'порядок режимов: Открытая → Полуоткрытая → Закрытая');
  ok(/^Закрытая — /.test(ru.modeDesc), 'под селектором описание закрытого режима: ' + ru.modeDesc);

  await evaluate(`(() => {
    const s = document.getElementById('langSel');
    s.value = 'en';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(250);
  const en = await evaluate(`({
    lang: document.documentElement.lang,
    title: document.title,
    status: document.getElementById('status').textContent,
    start: document.getElementById('btn-start').textContent,
    legend: document.getElementById('legend').textContent,
    desc: document.getElementById('setupDesc').textContent,
    sel: document.getElementById('langSel').value,
    subtitle: document.getElementById('subtitle').textContent,
    rules: document.querySelector('details.rules summary').textContent,
    stored: localStorage.getItem('junqi.lang'),
    setupOptions: [...document.querySelectorAll('#setup option')].slice(0, 2).map(o => o.textContent),
    modeLabel: document.querySelector('#visibility').closest('label').querySelector('span').textContent,
    modes: [...document.querySelectorAll('#visibility option')].map(o => o.textContent),
    modeDesc: document.getElementById('modeDesc').textContent,
  })`);
  eq(en.lang, 'en', 'язык документа переключился');
  ok(/Junqi/.test(en.title), 'заголовок на английском: ' + en.title);
  ok(/Setup/.test(en.status), 'статус на английском: ' + en.status);
  eq(en.start, 'Start game', 'кнопка на английском');
  ok(/Field Marshal/.test(en.legend), 'таблица званий на английском');
  ok(en.desc.length > 10 && !/[А-Яа-яЁё]/.test(en.desc), 'описание схемы на английском: ' + en.desc);
  eq(en.sel, 'en', 'переключатель показывает английский');
  ok(/closed/i.test(en.subtitle), 'подзаголовок на английском: ' + en.subtitle);
  eq(en.modeLabel, 'Game mode', 'настройка на английском');
  eq(en.modes, ['Open', 'Semi-open', 'Closed'], 'режимы на английском');
  ok(/^Closed — /.test(en.modeDesc), 'описание режима на английском: ' + en.modeDesc);
  eq(en.rules, 'Rules and modes', 'раздел правил переведён');
  eq(en.stored, 'en', 'выбор языка запомнен');
  ok(en.setupOptions.every(t => !/[А-Яа-яЁё]/.test(t)), 'варианты расстановки без кириллицы: ' + en.setupOptions.join(', '));

  // описание меняется вместе с выбранным режимом
  await evaluate(`(() => {
    const s = document.getElementById('visibility');
    s.value = 'open';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);
  const enOpen = await evaluate(`document.getElementById('modeDesc').textContent`);
  ok(/^Open — /.test(enOpen), 'описание открытого режима: ' + enOpen);

  // перезагрузка без параметра сохраняет английский
  await page.send('Page.navigate', { url: BASE + '?x=1' });
  await sleep(800);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница перезагрузилась');
  const afterReload = await evaluate(`({
    lang: document.documentElement.lang,
    start: document.getElementById('btn-start').textContent,
    sel: document.getElementById('langSel').value,
  })`);
  eq(afterReload.lang, 'en', 'после перезагрузки язык сохранился');
  eq(afterReload.start, 'Start game', 'кнопка осталась английской');

  // ссылка ?lang=en сразу открывает английский
  await page.send('Page.navigate', { url: BASE + '?lang=en&x=1' });
  await sleep(800);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница открылась по ссылке');
  const byUrl = await evaluate(`({ lang: document.documentElement.lang, start: document.getElementById('btn-start').textContent })`);
  eq(byUrl.lang, 'en', 'параметр lang=en включает английский');
  eq(byUrl.start, 'Start game', 'кнопка на английском по ссылке');

  // и обратно
  await evaluate(`(() => {
    const s = document.getElementById('langSel');
    s.value = 'ru';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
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
