// Проверка, что автономный junqi.html и styles.css не разъехались с исходниками.
// Запуск:  node tests/build.test.mjs   (после node build.mjs)
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const strip = s => s.replace(/^export /gm, '').trim();

const html = read('junqi.html');
const engine = strip(read('engine.js'));
const glyphs = strip(read('glyphs.js'));
const ai = strip(read('ai.js'));

const engineMatch = html.match(/\/\/ ===== ENGINE START =====\n([\s\S]*?)\n\/\/ ===== ENGINE END =====/);
assert.ok(engineMatch, 'в junqi.html нет блока ENGINE');
assert.equal(engineMatch[1].trim(), engine, 'движок в junqi.html устарел — запустите node build.mjs');

const glyphMatch = html.match(/\/\/ ===== GLYPHS START =====\n([\s\S]*?)\n\s*\/\/ ===== GLYPHS END =====/);
assert.ok(glyphMatch, 'в junqi.html нет блока GLYPHS');
assert.equal(glyphMatch[1].trim(), glyphs, 'значки в junqi.html устарели — запустите node build.mjs');

const aiMatch = html.match(/\/\/ ===== AI START =====\n([\s\S]*?)\n\s*\/\/ ===== AI END =====/);
assert.ok(aiMatch, 'в junqi.html нет блока AI');
assert.equal(aiMatch[1].trim(), ai, 'ИИ в junqi.html устарел — запустите node build.mjs');

const cssMatch = html.match(/<style>\r?\n([\s\S]*?)\r?\n<\/style>/);
assert.ok(cssMatch, 'в junqi.html нет блока <style>');
const css = read('styles.css');
assert.ok(css.includes(cssMatch[1].trim()), 'styles.css устарел — запустите node build.mjs');

console.log('OK: сборка синхронна (engine.js, glyphs.js, ai.js, styles.css)');
