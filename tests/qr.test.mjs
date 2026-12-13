// QR-код приглашения: матрицы сверены с эталонной библиотекой qrcode (Python),
// здесь закрепляем результат хешами и проверяем структуру.
// Запуск: node tests/qr.test.mjs

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

new Function(fs.readFileSync(path.join(ROOT, 'qr.js'), 'utf8'))();
const QR = globalThis.QR;
ok(!!QR && typeof QR.encode === 'function', 'qr.js отдаёт encode');

const rowsOf = qr => {
  const rows = [];
  for (let y = 0; y < qr.size; y++) {
    let row = '';
    for (let x = 0; x < qr.size; x++) row += qr.get(x, y) ? '1' : '0';
    rows.push(row);
  }
  return rows;
};
const hashOf = rows => crypto.createHash('sha256').update(rows.join('\n')).digest('hex');

// эталоны получены из python-qrcode (error L, маска 0, байтовый режим) и совпали бит в бит
const REFERENCE = [
  { text: 'A', version: 1, size: 21, hash: 'f195dbbdf146dae0ddeba600cfb966e631eeab6cbf78410286bda1914ca89458' },
  { text: 'https://junqi.example/?room=AB12CD', version: 3, size: 29, hash: 'e331ba4441758e3ca02b808b5101bbc30196f5f4ae075eecc4cdf9988e17f42f' },
  { text: 'https://mihtus-hue.github.io/junqi/?room=AB12CD', version: 3, size: 29, hash: '03c9fc07a6c1de85a62e048e2adc0c573d8ab478fcbc85cabbad5a435405f548' },
];

for (const ref of REFERENCE) {
  const qr = QR.encode(ref.text);
  eq(qr.version, ref.version, 'версия для ' + ref.text.slice(0, 30));
  eq(qr.size, ref.size, 'размер матрицы');
  const rows = rowsOf(qr);
  eq(hashOf(rows), ref.hash, 'матрица совпадает с эталоном: ' + ref.text.slice(0, 40));
}

// структура: три поисковых узора, синхронизация, тёмный модуль
{
  const qr = QR.encode('https://example.com/?room=ABCDEF');
  const size = qr.size;
  const finderOk = (row, col) => {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const expected = dr === 0 || dr === 6 || dc === 0 || dc === 6
          || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        if (qr.get(col + dc, row + dr) !== expected) return false;
      }
    }
    return true;
  };
  ok(finderOk(0, 0), 'поисковый узор в левом верхнем углу');
  ok(finderOk(0, size - 7), 'поисковый узор в правом верхнем углу');
  ok(finderOk(size - 7, 0), 'поисковый узор в левом нижнем углу');
  let timing = true;
  for (let i = 8; i < size - 8; i++) {
    if (qr.get(i, 6) !== (i % 2 === 0)) timing = false;
    if (qr.get(6, i) !== (i % 2 === 0)) timing = false;
  }
  ok(timing, 'линии синхронизации на месте');
  eq(qr.get(8, size - 8), true, 'тёмный модуль стоит там, где нужно');
  eq(hashOf(rowsOf(qr)), hashOf(rowsOf(QR.encode('https://example.com/?room=ABCDEF'))), 'кодирование детерминировано');
}

// границы версий
{
  eq(QR.encode('x'.repeat(17)).version, 1, '17 байт — версия 1');
  eq(QR.encode('x'.repeat(32)).version, 2, '32 байта — версия 2');
  eq(QR.encode('x'.repeat(100)).version, 5, '100 байт — версия 5');
  eq(QR.encode('x'.repeat(250)).version, 10, '250 байт — версия 10');
  let threw = false;
  try { QR.encode('x'.repeat(400)); } catch (e) { threw = true; }
  eq(threw, true, 'слишком длинная строка отклоняется');
}

// UTF-8: кириллический адрес кодируется как байты
{
  const qr = QR.encode('https://пример.дом/комната/AB12CD');
  ok(qr.size >= 29, 'кириллица кодируется: версия ' + qr.version);
}

console.log('OK: ' + checks + ' проверок пройдено');
