// Игротека — главная страница сайта.
// Тема ставится до первой отрисовки, чтобы не мигала светлая/тёмная версия.
(function () {
  'use strict';

  var root = document.documentElement;
  var THEME_KEY = 'junqi.theme';

  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* приватный режим */ }
  }

  var savedTheme = read(THEME_KEY);
  if (savedTheme === 'light' || savedTheme === 'dark') root.dataset.theme = savedTheme;

  // Старые ссылки-приглашения вида /?room=ABCDEF ведут в сетевой клиент.
  // Сервер делает это сам, но статический хостинг и file:// тоже должны работать.
  try {
    var params = new URLSearchParams(location.search);
    if (params.has('room')) {
      location.replace('app.html' + location.search + location.hash);
      return;
    }
  } catch (e) { /* старый браузер: пусть решает сервер */ }

  var COPY = {
    ru: {
      theme: 'Светлая или тёмная тема',
      description: 'Игротека: настольные игры в браузере. Цзюньци — китайские военные шахматы: одиночная игра, вдвоём за одним устройством и по сети.'
    },
    en: {
      theme: 'Light or dark theme',
      description: 'Game Shelf: board games in your browser. Junqi — Chinese military chess for one player, two players on one device, or online.'
    },
    zh: {
      theme: '浅色或深色主题',
      description: '桌游馆：浏览器里的桌游。军棋（中国军棋）支持单人对电脑、双人同屏和联网对局。'
    }
  };

  function currentTheme() {
    return root.dataset.theme === 'light' ? 'light' : 'dark';
  }

  function paintTheme(theme) {
    root.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#ece1cb' : '#0b1310');
  }

  function applyTheme(theme, remember) {
    paintTheme(theme);
    if (remember) write(THEME_KEY, theme);
  }

  function gameHref(anchor, lang) {
    var url;
    try { url = new URL(anchor.getAttribute('href'), location.href); }
    catch (e) { return anchor.getAttribute('href'); }
    url.searchParams.set('lang', lang === 'zh' ? 'zh-CN' : lang);
    return url.href;
  }

  function boot() {
    var I18N = window.I18N;
    var lang = I18N ? I18N.getLang() : 'ru';
    var copy = COPY[lang] || COPY.ru;
    var langSel = document.getElementById('langSel');
    var themeBtn = document.getElementById('themeBtn');

    if (themeBtn) {
      themeBtn.setAttribute('aria-label', copy.theme);
      themeBtn.title = copy.theme;
      themeBtn.addEventListener('click', function () {
        applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
      });
    }

    if (I18N) {
      if (langSel) {
        langSel.value = lang;
        langSel.addEventListener('change', function () {
          lang = I18N.setLang(langSel.value);
          copy = COPY[lang] || COPY.ru;
          if (themeBtn) {
            themeBtn.setAttribute('aria-label', copy.theme);
            themeBtn.title = copy.theme;
          }
          var meta = document.querySelector('meta[name="description"]');
          if (meta) meta.setAttribute('content', copy.description);
          var links = document.querySelectorAll('a[data-game-link]');
          for (var i = 0; i < links.length; i++) links[i].href = gameHref(links[i], lang);
        });
      }

      var meta = document.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute('content', copy.description);

      var links = document.querySelectorAll('a[data-game-link]');
      for (var i = 0; i < links.length; i++) links[i].href = gameHref(links[i], lang);
    }

    // Офлайн-оболочка нужна и главной, и игре. На file:// service worker не регистрируется.
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () { /* не критично */ });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
