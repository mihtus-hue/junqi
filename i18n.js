// Русский и английский интерфейс.
// Работает и как отдельный скрипт (онлайн-клиент), и внутри автономного junqi.html,
// куда его вставляет build.mjs. Ключей нет: переводы стоят рядом в разметке
// (data-ru/data-en) и в вызовах L('по-русски', 'in English').

(function (global) {
  'use strict';

  var LANGS = ['ru', 'en'];
  var LANG_KEY = 'junqi.lang';
  var lang = 'ru';

  // Английские названия званий: движок хранит русские, интерфейс подставляет нужные.
  var TYPE_EN = {
    siling: 'Field Marshal',
    junzhang: 'General',
    shizhang: 'Major General',
    lvzhang: 'Brigadier',
    tuanzhang: 'Colonel',
    yingzhang: 'Major',
    lianzhang: 'Captain',
    paizhang: 'Lieutenant',
    gongbing: 'Engineer',
    zhadan: 'Bomb',
    dilei: 'Mine',
    junqi: 'Flag',
  };

  function getLang() { return lang; }

  function L(ru, en) { return lang === 'en' ? en : ru; }

  function pick(el) {
    return lang === 'en'
      ? (el.dataset.en != null ? el.dataset.en : el.dataset.ru || '')
      : (el.dataset.ru || '');
  }

  function applyDom(root) {
    if (typeof document === 'undefined') return;
    var scope = root || document;
    var nodes = scope.querySelectorAll('[data-ru]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        var ph = lang === 'en' ? el.dataset.enPh : el.dataset.ruPh;
        if (ph != null) el.placeholder = ph;
        continue;
      }
      el.textContent = pick(el);
      var title = lang === 'en' ? el.dataset.enTitle : el.dataset.ruTitle;
      if (title != null) el.title = title;
    }
    var titleEl = scope.querySelector ? scope.querySelector('title[data-ru]') : null;
    if (titleEl) titleEl.textContent = pick(titleEl);
  }

  function setLang(next) {
    if (LANGS.indexOf(next) < 0 || next === lang) return lang;
    lang = next;
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* приватный режим */ }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      applyDom(document);
    }
    return lang;
  }

  function initLang() {
    var saved = null;
    try { saved = localStorage.getItem(LANG_KEY); } catch (e) { /* приватный режим */ }
    var urlLang = null;
    try {
      var m = /[?&]lang=(ru|en)\b/.exec(location.search);
      if (m) urlLang = m[1];
    } catch (e) { /* не в браузере */ }
    if (urlLang) {
      lang = urlLang;
      try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* приватный режим */ }
    } else {
      lang = LANGS.indexOf(saved) >= 0 ? saved : 'ru';
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      applyDom(document);
    }
    return lang;
  }

  global.I18N = {
    LANGS: LANGS,
    L: L,
    t: L,
    getLang: getLang,
    setLang: setLang,
    applyDom: applyDom,
    initLang: initLang,
    TYPE_EN: TYPE_EN,
    typeName: function (type, ruName) { return L(ruName, TYPE_EN[type] || ruName); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
