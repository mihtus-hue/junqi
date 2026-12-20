// Оформление: координатная рамка, материалы тем и цифры с линией.
// Запуск: node tests/theme.test.mjs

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

const page = await launch({ width: 1100, height: 1000, url: PAGE });
const { evaluate, sleep, waitFor } = page;

try {
  ok(await waitFor(`!!document.querySelector('.cell .piece')`, 10000), 'страница загрузилась');
  await evaluate(`(() => {
    document.getElementById('level').value = 'easy';
    document.getElementById('btn-start').click();
    return true;
  })()`);
  ok(await waitFor(`window.__junqi.S.phase === 'play'`, 10000), 'партия началась');

  const labels = await evaluate(`(() => {
    const text = sel => [...document.querySelectorAll(sel + ' span')].map(s => s.textContent).join('');
    const top = getComputedStyle(document.querySelector('#coordsTop'));
    const left = getComputedStyle(document.querySelector('#coordsLeft'));
    return {
      top: text('#coordsTop'), bottom: text('#coordsBottom'),
      left: text('#coordsLeft'), right: text('#coordsRight'),
      letterSize: parseFloat(top.fontSize), numberSize: parseFloat(left.fontSize),
      letterWeight: top.fontWeight, numberWeight: left.fontWeight,
      numberVariant: left.fontVariantNumeric,
      aria: document.querySelector('.cell').getAttribute('aria-label'),
    };
  })()`);
  eq(labels.top, 'ABCDE', 'буквы сверху');
  eq(labels.bottom, 'ABCDE', 'буквы снизу');
  eq(labels.left, '123456789101112', 'цифры слева');
  eq(labels.right, '123456789101112', 'цифры справа');
  ok(labels.numberSize > labels.letterSize, 'цифры координат крупнее букв: ' + labels.numberSize + ' > ' + labels.letterSize);
  eq(labels.letterWeight, '400', 'буквы координат не жирные');
  eq(labels.numberWeight, '400', 'цифры координат не жирные');
  ok(/lining-nums/.test(labels.numberVariant), 'координатные цифры lining-nums: ' + labels.numberVariant);
  ok(/[A-E](?:1|2|3|4|5|6|7|8|9|10|11|12)/.test(labels.aria || ''), 'координата есть в aria-label клетки: ' + labels.aria);

  const dark = await evaluate(`(() => {
    const p = document.querySelector('.piece.red');
    const t = p.querySelector('.face svg text');
    const l = p.querySelector('.face svg line');
    const back = document.querySelector('.piece.back');
    const backMark = back ? back.querySelector('.back-mark') : null;
    const cs = getComputedStyle(p);
    return {
      bg: cs.backgroundColor, color: cs.color, image: cs.backgroundImage,
      border: cs.borderColor, weight: t ? t.getAttribute('font-weight') : null,
      family: t ? t.getAttribute('font-family') : null,
      variant: t ? getComputedStyle(t).fontVariantNumeric : null,
      line: l ? l.getAttribute('stroke-width') : null,
      backBg: back ? getComputedStyle(back).backgroundColor : null,
      backBorder: back ? getComputedStyle(back).borderColor : null,
      backBorderWidth: back ? getComputedStyle(back).borderWidth : null,
      backMark: backMark ? getComputedStyle(backMark).color : null,
      backFilter: backMark ? getComputedStyle(backMark).filter : null,
      backFill: back ? back.querySelector('.back-mark svg path')?.getAttribute('fill') : null,
      backImage: back ? getComputedStyle(back).backgroundImage : null,
      theme: document.documentElement.dataset.theme || 'dark',
    };
  })()`);
  eq(dark.theme, 'dark', 'по умолчанию тёмная тема');
  eq(dark.bg, 'rgb(201, 164, 92)', 'тёмная тема: матовая латунь');
  ok(/linear-gradient|repeating-linear-gradient/.test(dark.image), 'у латуни есть фактура');
  ok(/Georgia/.test(dark.family || ''), 'цифры набраны Georgia: ' + dark.family);
  eq(dark.weight, '600', 'вес цифр 600');
  ok(/lining-nums/.test(dark.variant || ''), 'цифры на фишках lining-nums: ' + dark.variant);
  eq(dark.line, '1.6', 'под цифрой тонкая линия');
  eq(dark.backBg, 'rgb(201, 164, 92)', 'рубашка: тот же материал, что у фишки');
  eq(dark.backBorder, 'rgb(108, 155, 192)', 'тёмная тема: синий кант рубашки');
  eq(dark.backBorderWidth, '1px', 'кант рубашки тонкий');
  eq(dark.backMark, 'rgb(216, 191, 144)', 'щит рубашки цвета B1');
  eq(dark.backFill, 'none', 'поле щита не затемнено');
  ok(/drop-shadow/.test(dark.backFilter || ''), 'щит выглядит тиснёным');

  await evaluate(`document.getElementById('btn-theme').click(), true`);
  await sleep(300);
  const light = await evaluate(`(() => {
    const p = document.querySelector('.piece.red');
    const l = p.querySelector('.face svg line');
    const back = document.querySelector('.piece.back');
    const backMark = back ? back.querySelector('.back-mark') : null;
    return {
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(p).backgroundColor,
      color: getComputedStyle(p).color,
      line: l ? l.getAttribute('stroke-width') : null,
      hasTop: document.querySelectorAll('#coordsTop span').length,
      backBg: back ? getComputedStyle(back).backgroundColor : null,
      backBorder: back ? getComputedStyle(back).borderColor : null,
      backMark: backMark ? getComputedStyle(backMark).color : null,
      backFill: back ? back.querySelector('.back-mark svg path')?.getAttribute('fill') : null,
    };
  })()`);
  eq(light.theme, 'light', 'тема переключилась');
  eq(light.bg, 'rgb(251, 245, 230)', 'светлая тема: светлый бамбук');
  ok(light.color !== dark.color, 'тушь меняется вместе с темой');
  eq(light.line, '1.6', 'линия сохраняется в светлой теме');
  eq(light.hasTop, 5, 'координаты остаются после переключения темы');
  eq(light.backBg, 'rgb(251, 245, 230)', 'светлая рубашка: тот же бамбук');
  eq(light.backBorder, 'rgb(51, 87, 127)', 'светлая тема: синий кант рубашки');
  eq(light.backMark, 'rgb(231, 220, 194)', 'светлый щит цвета B1');
  eq(light.backFill, 'none', 'поле щита не затемнено и в светлой теме');

  eq(page.errors.length, 0, 'ошибок в консоли нет: ' + page.errors.join(' | '));
} finally {
  await page.close();
}

console.log('OK: ' + checks + ' проверок пройдено');
