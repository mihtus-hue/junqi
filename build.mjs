// Сборка: 1) вставляет общий движок, значки и ИИ в автономный junqi.html,
//          2) собирает styles.css для онлайн-клиента (стили junqi.html + app-extra.css).
// Запуск: node build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const write = (f, s) => fs.writeFileSync(path.join(ROOT, f), s);

const engine = read('engine.js').replace(/^export /gm, '').trim();
const glyphs = read('glyphs.js').replace(/^export /gm, '').trim();
const ai = read('ai.js').replace(/^export /gm, '').trim();
const i18n = read('i18n.js').trim();

/* ---------- 1. автономный junqi.html ---------- */
let html = read('junqi.html');
const re = /(\/\/ ===== ENGINE START =====\n)[\s\S]*?(\n\/\/ ===== ENGINE END =====)/;
if (!re.test(html)) throw new Error('в junqi.html нет маркеров // ===== ENGINE START/END =====');
html = html.replace(re, (m, start, end) => start + engine + end);

const reGlyphs = /(\/\/ ===== GLYPHS START =====\n)[\s\S]*?(\n\s*\/\/ ===== GLYPHS END =====)/;
if (!reGlyphs.test(html)) throw new Error('в junqi.html нет маркеров // ===== GLYPHS START/END =====');
html = html.replace(reGlyphs, (m, start, end) => start + glyphs + end);

const reAi = /(\/\/ ===== AI START =====\n)[\s\S]*?(\n\s*\/\/ ===== AI END =====)/;
if (!reAi.test(html)) throw new Error('в junqi.html нет маркеров // ===== AI START/END =====');
html = html.replace(reAi, (m, start, end) => start + ai + end);

const reI18n = /(\/\/ ===== I18N START =====\n)[\s\S]*?(\n\/\/ ===== I18N END =====)/;
if (!reI18n.test(html)) throw new Error('в junqi.html нет маркеров // ===== I18N START/END =====');
html = html.replace(reI18n, (m, start, end) => start + i18n + end);

// ИИ в Web Worker: тот же движок и ИИ, но отдельным потоком — интерфейс не замирает.
const workerShim = [
  'const __engine = AI(QI);',
  'self.onmessage = function (e) {',
  '  const msg = e.data || {};',
  '  try {',
  '    const mv = __engine.chooseMove(msg.opts || {});',
  '    self.postMessage({ id: msg.id, move: mv });',
  '  } catch (err) {',
  '    self.postMessage({ id: msg.id, error: String((err && err.message) || err) });',
  '  }',
  '};',
].join('\n');
const workerSrc = [engine, ai, workerShim].join('\n\n');
const reWorker = /(\/\/ ===== WORKER START =====\n)[\s\S]*?(\n\/\/ ===== WORKER END =====)/;
if (!reWorker.test(html)) throw new Error('в junqi.html нет маркеров // ===== WORKER START/END =====');
html = html.replace(reWorker, (m, start, end) => start + workerSrc + end);
write('junqi.html', html);

/* ---------- 2. styles.css ---------- */
const cssMatch = html.match(/<style>\r?\n([\s\S]*?)\r?\n<\/style>/);
if (!cssMatch) throw new Error('в junqi.html нет блока <style>');
const extra = read('app-extra.css').trimEnd();
write(
  'styles.css',
  '/* Сгенерировано build.mjs: стили junqi.html + app-extra.css. Правьте источники, а не этот файл. */\n'
  + cssMatch[1] + '\n\n/* ---------- онлайн-клиент ---------- */\n' + extra + '\n',
);

/* ---------- 3. версия в PWA ---------- */
// sw.js и manifest.webmanifest получают версию из package.json: кэш обновляется сам при релизе.
const pkg = JSON.parse(read('package.json'));
let sw = read('sw.js');
if (!/const VERSION = '[^']*';/.test(sw)) throw new Error('в sw.js нет const VERSION = \'...\';');
sw = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${pkg.version}';`);
write('sw.js', sw);

console.log('build ok: junqi.html <- engine.js, glyphs.js, ai.js, i18n.js, worker(engine+ai); styles.css <- junqi.html + app-extra.css; sw.js v' + pkg.version);
