// Значки званий и пиктограммы фигур — общие для автономной (junqi.html)
// и сетевой (app.js) версий. Фабрика, потому что нужен словарь типов из движка.
export const GLYPHS = (TYPE, ZH_NAMES) => {
  'use strict';

  // Традиционные обозначения 军棋: два иероглифа в строку, как на прямоугольных фишках.
  const HANZI = ZH_NAMES || {
    siling: '司令', junzhang: '军长', shizhang: '师长', lvzhang: '旅长',
    tuanzhang: '团长', yingzhang: '营长', lianzhang: '连长', paizhang: '排长',
    gongbing: '工兵', zhadan: '炸弹', dilei: '地雷', junqi: '军旗',
  };

  function starPath(cx, cy, R, r) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 ? r : R;
      pts.push((cx + rad * Math.cos(a)).toFixed(2) + ' ' + (cy + rad * Math.sin(a)).toFixed(2));
    }
    return 'M' + pts.join(' L') + ' Z';
  }

  // Значки звания: шевроны 1–3, звёзды 4–6, крупные звёзды 7–9.
  function insigniaGroup(ins, cy) {
    if (!ins) return '';
    const span = 100 / ins.n;
    let body = '';
    if (ins.k === 'chev') {
      for (let i = 0; i < ins.n; i++) {
        const x = span * (i + 0.5);
        body += `<path d="M${(x - 7).toFixed(1)} ${cy + 6} L${x.toFixed(1)} ${cy - 6} L${(x + 7).toFixed(1)} ${cy + 6}"`
          + ' fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>';
      }
    } else {
      const R = ins.big ? 11 : 7.2;
      for (let i = 0; i < ins.n; i++) {
        body += `<path d="${starPath(span * (i + 0.5), cy, R, R * 0.44)}" fill="currentColor"/>`;
      }
    }
    return body;
  }

  // Полоска значков для таблицы.
  function insigniaSVG(type) {
    const ins = TYPE[type].ins;
    if (!ins) return '';
    return `<svg viewBox="0 0 100 26" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${insigniaGroup(ins, 13)}</svg>`;
  }

  // Лицевая сторона фигуры: крупная цифра старшинства и значки под ней.
  function rankSVG(type) {
    const meta = TYPE[type];
    return '<svg viewBox="0 0 150 100" aria-hidden="true">'
      + `<text x="75" y="37" text-anchor="middle" dominant-baseline="central" font-size="58" font-weight="600"`
      + ' font-family="Georgia,\'Times New Roman\',serif" fill="currentColor"'
      + ' style="font-variant-numeric:lining-nums tabular-nums;font-feature-settings:\'lnum\' 1,\'tnum\' 1">' + meta.v + '</text>'
      + '<line x1="48" y1="58" x2="102" y2="58" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>'
      + '<g transform="translate(15 -15) scale(1.15)">' + insigniaGroup(meta.ins, 84) + '</g>'
      + '</svg>';
  }

  // Только значки звания, без цифры: «графическая» система обозначений.
  function insigniaFace(type) {
    const meta = TYPE[type];
    if (!meta.ins) return '';
    return '<svg viewBox="0 0 150 100" aria-hidden="true">'
      + '<g transform="translate(15 -10) scale(1.2)">' + insigniaGroup(meta.ins, 50) + '</g></svg>';
  }

  function hanziFace(type) {
    const chars = (HANZI[type] || '').split('');
    if (!chars.length) return '';
    return '<span class="hanzi">' + chars.map(c => '<b>' + c + '</b>').join('') + '</span>';
  }

  const SYMBOL = {
    flag: '<svg viewBox="0 0 100 100" aria-hidden="true">'
      + '<path d="M36 88 V15" stroke="currentColor" stroke-width="7" stroke-linecap="round" fill="none"/>'
      + '<path d="M40 17 L82 31 L40 45 Z" fill="currentColor"/>'
      + '<path d="M21 88 H54" stroke="currentColor" stroke-width="7" stroke-linecap="round" fill="none"/>'
      + '</svg>',
    mine: '<svg viewBox="0 0 100 100" aria-hidden="true">'
      + '<g stroke="currentColor" stroke-width="9" stroke-linecap="round" fill="none">'
      + '<path d="M50 78 V92"/><path d="M28 55 H14"/><path d="M72 55 H86"/>'
      + '<path d="M36 41 L26 31"/><path d="M64 41 L74 31"/><path d="M36 69 L26 79"/><path d="M64 69 L74 79"/>'
      + '</g>'
      + '<path d="M50 36 V20" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/>'
      + '<circle cx="50" cy="16" r="5.5" fill="currentColor"/>'
      + '<circle cx="50" cy="55" r="23" fill="currentColor"/>'
      + '</svg>',
    bomb: '<svg viewBox="0 0 100 100" aria-hidden="true">'
      + '<circle cx="45" cy="61" r="25" fill="currentColor"/>'
      + '<path d="M61 42 L75 27" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" fill="none"/>'
      + '<g stroke="currentColor" stroke-width="4.5" stroke-linecap="round" fill="none">'
      + '<path d="M79 21 L90 11"/><path d="M71 14 L73 2"/><path d="M90 30 L99 27"/>'
      + '</g>'
      + '</svg>',
  };

  function pieceFace(type, notation) {
    const meta = TYPE[type];
    if (meta.sym) return `<span class="sym">${SYMBOL[meta.sym]}</span>`;
    if (notation === 'chinese') return `<span class="face hanzi-face">${hanziFace(type)}</span>`;
    if (notation === 'graphic') return `<span class="face insignia-face">${insigniaFace(type)}</span>`;
    return `<span class="face">${rankSVG(type)}</span>`;
  }

  // «Рубашка» закрытой фигуры противника: щит со звездой, без звания и цифры.
  const BACK = '<svg viewBox="0 0 100 100" aria-hidden="true">'
    + '<path d="M50 12 L82 24 V52 C82 70 68 82 50 90 C32 82 18 70 18 52 V24 Z"'
    + ' fill="none" stroke="currentColor" stroke-width="5.5" stroke-linejoin="round" opacity=".9"/>'
    + `<path d="${starPath(50, 48, 13, 5.7)}" fill="currentColor" opacity=".9"/>`
    + '</svg>';

  return { starPath, insigniaGroup, insigniaSVG, rankSVG, insigniaFace, hanziFace, SYMBOL, pieceFace, BACK, HANZI };
};
