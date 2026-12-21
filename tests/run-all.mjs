// Последовательный прогон headless-тестов: используется в CI и локально.
// Запуск: node tests/run-all.mjs

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const STEPS = [
  ['сборка', ['build.mjs']],
  ['сборка синхронна', ['tests/build.test.mjs']],
  ['правила', ['tests/engine.test.mjs']],
  ['ИИ', ['tests/ai.test.mjs']],
  ['свойства движка', ['tests/property.test.mjs']],
  ['QR-коды', ['tests/qr.test.mjs']],
  ['сервер', ['tests/server.test.mjs']],
  ['HTTP-обвязка', ['tests/server-http.test.mjs']],
  ['главная-хаб', ['tests/hub.test.mjs']],
  ['хранилище', ['tests/store.test.mjs']],
  ['безопасность', ['tests/security.test.mjs']],
];

let failed = 0;
const started = Date.now();

for (const [title, args] of STEPS) {
  const t0 = Date.now();
  const res = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
  const ok = res.status === 0;
  const tail = (res.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
  const err = (res.stderr || '').trim().split('\n').filter(Boolean).slice(-2).join(' | ');
  const ms = Date.now() - t0;
  console.log((ok ? 'OK   ' : 'FAIL ') + title.padEnd(18) + ' ' + (ok ? tail : err) + '  (' + ms + ' мс)');
  if (!ok) failed++;
}

const total = Date.now() - started;
console.log((failed ? 'ПРОВАЛЕНО: ' + failed : 'ВСЁ ЗЕЛЁНОЕ') + ' · ' + Math.round(total / 100) / 10 + ' с');
process.exit(failed ? 1 : 0);
