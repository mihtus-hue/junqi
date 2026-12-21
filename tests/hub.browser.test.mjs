// Главная-хаб в браузере: языки, тема, ссылки, предвыбор режима и телефон.
// Запуск: node tests/hub.browser.test.mjs

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { launch, findBrowser } from './cdp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

if (!findBrowser()) {
  console.log('SKIP: браузер не найден (укажите BROWSER_PATH)');
  process.exit(0);
}

const app = createApp({ moveMs: 5000, graceMs: 2000 });
const addr = await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;

let page = null;
try {
  page = await launch({ width: 1440, height: 1000, url: `${base}/?lang=ru` });
  const { evaluate, waitFor, close } = page;

  ok(await waitFor(`document.readyState === 'complete' && !!document.querySelector('.play-card')`, 10000),
    'главная загрузилась');

  const initial = await evaluate(`(() => {
    const link = sel => new URL(document.querySelector(sel).href);
    return {
      title: document.title,
      h1: document.querySelector('h1').innerText.replace(/\\s+/g, ' ').trim(),
      brand: document.querySelector('.brand-name').textContent,
      single: link('.play-card-primary').searchParams.get('mode'),
      online: link('.play-card:not(.play-card-primary)').href,
      hotseat: link('.text-link').searchParams.get('mode'),
      lang: document.documentElement.lang,
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  })()`);
  eq(initial.lang, 'ru', 'язык по умолчанию — русский');
  ok(/军棋/.test(initial.h1) && /Цзюньци/.test(initial.h1), 'на первом экране — цзюньци');
  eq(initial.brand, 'Игротека', 'название хаба');
  eq(initial.single, 'ai', 'одиночная кнопка выбирает игру с компьютером');
  eq(initial.hotseat, 'duo', 'ссылка «вдвоём» выбирает второй режим');
  ok(/app\.html/.test(initial.online), 'сетевая кнопка ведёт в сетевой клиент');
  ok(initial.overflow <= 1, 'на широком экране нет горизонтальной прокрутки: ' + initial.overflow);

  // Языки: все три, ссылки получают актуальный lang.
  for (const [lang, brand, word] of [
    ['en', 'Game Shelf', 'Junqi'],
    ['zh', '桌游馆', '中国军棋'],
  ]) {
    await evaluate(`(() => {
      const s = document.getElementById('langSel');
      s.value = ${JSON.stringify(lang)};
      s.dispatchEvent(new Event('change'));
    })()`);
    const state = await evaluate(`(() => ({
      lang: document.documentElement.lang,
      brand: document.querySelector('.brand-name').textContent,
      h1: document.querySelector('h1').innerText,
      title: document.title,
      langParam: new URL(document.querySelector('.play-card-primary').href).searchParams.get('lang'),
      meta: document.querySelector('meta[name="description"]').content,
    }))()`);
    eq(state.lang, lang === 'zh' ? 'zh-CN' : lang, 'переключился язык: ' + lang);
    eq(state.brand, brand, 'название переведено: ' + lang);
    ok(state.h1.includes(word), 'название игры переведено: ' + lang);
    ok(state.title.length > 5, 'заголовок вкладки обновлён: ' + lang);
    eq(state.langParam, lang === 'zh' ? 'zh-CN' : lang, 'ссылка на игру получила язык: ' + lang);
    ok(state.meta.length > 20, 'описание страницы обновлено: ' + lang);
  }

  // Тема: переключается, сохраняется и меняет обложку доски.
  await evaluate(`document.getElementById('themeBtn').click(), true`);
  await page.sleep(150);
  const light = await evaluate(`({
    theme: document.documentElement.dataset.theme,
    saved: localStorage.getItem('junqi.theme'),
    bamboo: getComputedStyle(document.querySelector('.board-img-bamboo')).display,
    brass: getComputedStyle(document.querySelector('.board-img-brass')).display,
  })`);
  eq(light.theme, 'light', 'светлая тема включилась');
  eq(light.saved, 'light', 'выбор темы сохранён для игры');
  eq(light.bamboo, 'none', 'в светлой теме скрыта светлая обложка');
  eq(light.brass, 'block', 'в светлой теме показана тёмная обложка');

  await evaluate(`document.getElementById('themeBtn').click(), true`);
  await page.sleep(100);
  eq(await evaluate(`document.documentElement.dataset.theme`), 'dark', 'тёмная тема вернулась');

  // Service worker: повторная навигация по хабу не должна подменять кэш игры.
  ok(await waitFor(`navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true)`, 15000),
    'service worker готов');
  await page.send('Page.reload');
  await page.sleep(500);
  ok(await waitFor(`document.readyState === 'complete' && !!document.querySelector('.hero')`, 10000),
    'хаб перезагрузился под service worker');
  const cachedShell = await evaluate(`(async () => {
    const keys = await caches.keys();
    const key = keys.find(k => k.startsWith('junqi-'));
    if (!key) return { found: false };
    const cache = await caches.open(key);
    const hit = await cache.match('./junqi.html', { ignoreSearch: true });
    const text = hit ? await hit.text() : '';
    return { found: !!hit, game: text.includes('id="mode"'), hub: text.includes('id="collection"') };
  })()`);
  ok(cachedShell.found && cachedShell.game, 'в офлайн-кэше осталась одиночная игра');
  eq(cachedShell.hub, false, 'навигация по хабу не записала его вместо junqi.html');

  // Ссылка «вдвоём» действительно открывает второй режим в игре.
  await page.send('Page.navigate', { url: `${base}/junqi.html?mode=duo&lang=ru` });
  ok(await waitFor(`!!window.__junqi && window.__junqi.S.phase === 'setup'`, 15000),
    'одиночная страница открылась');
  eq(await evaluate(`document.getElementById('mode').value`), 'duo', 'режим «вдвоём» выбран по ссылке');
  ok((await evaluate(`document.getElementById('subtitle').textContent`)).includes('вдвоём'),
    'подзаголовок показывает игру вдвоём');

  await close();
  page = null;

  // Телефон: ничего не вылезает по ширине, кнопки режимов стоят друг под другом.
  page = await launch({ width: 390, height: 844, mobile: true, scale: 2, url: `${base}/?lang=ru` });
  ok(await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('.play-card')`, 10000),
    'главная открылась на телефоне');
  const mobile = await page.evaluate(`(() => {
    const cards = [...document.querySelectorAll('.play-card')].map(el => el.getBoundingClientRect());
    const primary = document.querySelector('.play-card-primary').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      stacked: cards[1].top - cards[0].top > 20,
      primaryHeight: primary.height,
      boardWidth: document.querySelector('.board-card').getBoundingClientRect().width,
    };
  })()`);
  ok(mobile.overflow <= 1, 'на телефоне нет горизонтальной прокрутки: ' + mobile.overflow);
  ok(mobile.stacked, 'режимы на телефоне идут в одну колонку');
  ok(mobile.primaryHeight >= 44, 'главная кнопка достаточно крупная');
  ok(mobile.boardWidth > 200, 'доска видна на телефоне');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  if (page) await page.close();
  await app.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
