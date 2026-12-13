// Китайский интерфейс (简体中文) и три системы обозначений фигур.
// Запуск: node tests/zh.test.mjs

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
const { evaluate, waitFor, sleep, send } = page;

try {
  // 1. автоопределение языка браузера: без параметра и без сохранённого выбора
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница загрузилась');
  const auto = await evaluate(`(() => ({
    lang: document.documentElement.lang,
    nav: navigator.language,
    stored: localStorage.getItem('junqi.lang'),
    hasHanzi: !!document.querySelector('.piece .hanzi'),
  }))()`);
  const expected = /^zh/i.test(auto.nav) ? 'zh-CN' : (/^ru/i.test(auto.nav) ? 'ru' : 'en');
  eq(auto.lang, expected, 'язык определён по браузеру: ' + auto.nav + ' -> ' + auto.lang);

  // 2. прямая ссылка ?lang=zh-CN
  await send('Page.navigate', { url: PAGE + '?lang=zh-CN' });
  await sleep(800);
  ok(await waitFor(`!!document.querySelector('.board .cell .piece')`, 8000), 'страница открылась по zh-CN');
  const zh = await evaluate(`(() => ({
    lang: document.documentElement.lang,
    sel: document.getElementById('langSel').value,
    status: document.getElementById('status').textContent,
    start: document.getElementById('btn-start').textContent,
    resign: document.getElementById('btn-resign').textContent,
    legend: document.getElementById('legend').textContent,
    rules: document.querySelector('details.rules summary').textContent,
    stored: localStorage.getItem('junqi.lang'),
    levels: [...document.querySelectorAll('#level option')].map(o => o.value).join(','),
    expert: [...document.querySelectorAll('#level option')].find(o => o.value === 'expert').textContent,
    modeLabel: document.querySelector('#visibility').closest('label').querySelector('span').textContent,
    mode: document.getElementById('visibility').value,
    modes: [...document.querySelectorAll('#visibility option')].map(o => o.value + ':' + o.textContent),
    modeDesc: document.getElementById('modeDesc').textContent,
  }))()`);
  eq(zh.lang, 'zh-CN', 'язык документа zh-CN');
  eq(zh.sel, 'zh', 'переключатель показывает 简体中文');
  ok(/布阵/.test(zh.status), 'статус на китайском: ' + zh.status);
  eq(zh.start, '开始对局', 'кнопка «开始对局»');
  eq(zh.resign, '认输', 'кнопка «认输»');
  ok(/司令/.test(zh.legend), 'таблица званий на китайском');
  eq(zh.rules, '规则与模式', 'раздел правил переведён');
  eq(zh.stored, 'zh', 'выбор языка сохранён');
  eq(zh.levels, 'easy,medium,hard,expert', 'четыре уровня сложности');
  eq(zh.expert, '专家', 'уровень «эксперт» переведён');
  eq(zh.modeLabel, '游戏模式', 'настройка «游戏模式»');
  eq(zh.mode, 'referee', 'по умолчанию 暗棋');
  eq(zh.modes, ['open:明棋', 'hidden:暗棋（阵亡亮子）', 'referee:暗棋'], 'порядок: 明棋 → 暗棋（阵亡亮子）→ 暗棋');
  eq(zh.modeDesc, '暗棋——交战后仅公布胜负结果，不公开棋子身份。', 'описание закрытого режима');

  // описания остальных режимов
  for (const [value, text] of [
    ['open', '明棋——双方棋子的身份始终公开。'],
    ['hidden', '暗棋（阵亡亮子）——仅公开阵亡棋子的身份，存活棋子保持隐藏。'],
  ]) {
    await evaluate(`(() => {
      const s = document.getElementById('visibility');
      s.value = '${value}';
      s.dispatchEvent(new Event('change'));
      return true;
    })()`);
    await sleep(150);
    eq(await evaluate(`document.getElementById('modeDesc').textContent`), text, 'описание ' + value);
  }
  await evaluate(`(() => {
    const s = document.getElementById('visibility');
    s.value = 'referee';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(150);

  // 3. обозначения фигур: цифры (по умолчанию), иероглифы, значки
  const numeric = await evaluate(`(() => {
    const p = document.querySelector('.piece .face');
    return { text: p.textContent.trim(), hanzi: !!p.querySelector('.hanzi'), digits: (p.textContent.match(/[1-9]/g) || []).length };
  })()`);
  ok(numeric.digits > 0, 'по умолчанию цифры: ' + JSON.stringify(numeric.text));

  await evaluate(`(() => {
    const s = document.getElementById('notation');
    s.value = 'chinese';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);
  const hanzi = await evaluate(`(() => {
    const faces = [...document.querySelectorAll('.piece .hanzi')];
    return {
      count: faces.length,
      sample: faces.slice(0, 6).map(f => f.textContent.trim()),
      stored: localStorage.getItem('junqi.notation'),
      digits: (document.querySelector('.piece').textContent.match(/[1-9]/g) || []).length,
    };
  })()`);
  eq(hanzi.count, 19, 'иероглифы на всех званиях (25 минус 6 символов): ' + hanzi.count);
  ok(hanzi.sample.every(t => /^[\u4e00-\u9fff]{2}$/.test(t)), 'по два иероглифа: ' + hanzi.sample.join(' '));
  eq(hanzi.digits, 0, 'цифр на фигурах нет');
  eq(hanzi.stored, 'chinese', 'обозначения запомнены');

  await evaluate(`(() => {
    const s = document.getElementById('notation');
    s.value = 'graphic';
    s.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(200);
  const graphic = await evaluate(`(() => {
    const p = document.querySelector('.piece .face');
    return {
      hanzi: !!p.querySelector('.hanzi'),
      insignia: p.classList.contains('insignia-face') && !!p.querySelector('svg'),
      text: p.textContent.trim(),
    };
  })()`);
  eq(graphic.hanzi, false, 'в графическом режиме нет иероглифов');
  eq(graphic.insignia, true, 'в графическом режиме значки звания');
  eq(graphic.text, '', 'в графическом режиме нет текста');

  // 4. обозначения не зависят от языка интерфейса
  await evaluate(`(() => {
    const s = document.getElementById('notation');
    s.value = 'chinese';
    s.dispatchEvent(new Event('change'));
    const l = document.getElementById('langSel');
    l.value = 'en';
    l.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await sleep(250);
  const mixed = await evaluate(`(() => ({
    lang: document.documentElement.lang,
    start: document.getElementById('btn-start').textContent,
    hanzi: document.querySelectorAll('.piece .hanzi').length,
  }))()`);
  eq(mixed.lang, 'en', 'интерфейс переключился на английский');
  eq(mixed.start, 'Start game', 'кнопка на английском');
  eq(mixed.hanzi, 19, 'иероглифы остались при английском интерфейсе');

  // 5. мобильная вёрстка с китайским: нет переполнения, иероглифы влезают в фигуру
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844,
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await evaluate(`(() => { const l = document.getElementById('langSel'); l.value='zh'; l.dispatchEvent(new Event('change')); return true; })()`);
  await evaluate(`(() => { const s = document.getElementById('visibility'); s.value='hidden'; s.dispatchEvent(new Event('change')); return true; })()`);
  await sleep(300);
  const mobile = await evaluate(`(() => {
    const board = document.querySelector('.board').getBoundingClientRect();
    const piece = document.querySelector('.piece').getBoundingClientRect();
    const face = document.querySelector('.piece .hanzi').getBoundingClientRect();
    return {
      vw: innerWidth,
      scrollW: document.documentElement.scrollWidth,
      boardW: Math.round(board.width),
      pieceW: Math.round(piece.width),
      faceW: Math.round(face.width),
      faceH: Math.round(face.height),
      pieceH: Math.round(piece.height),
      modeSel: (() => { const s = document.getElementById('visibility'); return { w: Math.round(s.getBoundingClientRect().width), client: s.clientWidth, scroll: s.scrollWidth, text: s.value }; })(),
      descW: Math.round(document.getElementById('modeDesc').getBoundingClientRect().width),
      ownW: Math.round(document.getElementById('modeDesc').parentElement.getBoundingClientRect().width),
    };
  })()`);
  ok(mobile.scrollW <= mobile.vw + 1, 'нет горизонтальной прокрутки: ' + mobile.scrollW);
  ok(mobile.faceW <= mobile.pieceW + 1, 'иероглифы по ширине влезают: ' + mobile.faceW + ' <= ' + mobile.pieceW);
  ok(mobile.faceH <= mobile.pieceH + 1, 'иероглифы по высоте влезают: ' + mobile.faceH + ' <= ' + mobile.pieceH);
  ok(mobile.modeSel.scroll <= mobile.modeSel.client + 1, 'названия режимов не обрезаются в селекте: ' + JSON.stringify(mobile.modeSel));
  ok(mobile.descW <= mobile.ownW + 1, 'описание режима не вылезает за карточку: ' + mobile.descW + ' <= ' + mobile.ownW);

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
