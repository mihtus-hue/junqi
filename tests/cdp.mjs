// Общий помощник для браузерных тестов: запуск Edge/Chrome через CDP.
// Используется тестами mobile.test.mjs; остальные тесты пока держат свой запуск.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CANDIDATES = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

export function findBrowser() {
  return CANDIDATES.filter(Boolean).find(p => fs.existsSync(p)) || null;
}

export async function launch(options = {}) {
  const {
    width = 1280, height = 1000, mobile = false, scale = 1,
    url = 'about:blank', browser = findBrowser(),
  } = options;
  if (!browser) throw new Error('браузер не найден (укажите BROWSER_PATH)');

  const port = 9900 + Math.floor(Math.random() * 900);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'junqi-cdp-'));
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--allow-file-access-from-files', '--no-sandbox', '--mute-audio',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
    `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
    } catch { /* ещё не поднялся */ }
    if (!wsUrl) await new Promise(r => setTimeout(r, 120));
  }
  if (!wsUrl) throw new Error('не дождались DevTools');

  const cdp = new WebSocket(wsUrl);
  await new Promise((res, rej) => { cdp.onopen = res; cdp.onerror = () => rej(new Error('CDP не открылся')); });

  let msgId = 0;
  const pending = new Map();
  const errors = [];
  cdp.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails?.exception?.description || 'exception');
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++msgId;
    pending.set(id, { res, rej });
    cdp.send(JSON.stringify({ id, method, params }));
  });

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function evaluate(expression) {
    for (let attempt = 0; ; attempt++) {
      try {
        const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (out.exceptionDetails) throw new Error('JS: ' + (out.exceptionDetails.exception?.description || 'ошибка'));
        return out.result.value;
      } catch (err) {
        const transient = /context was destroyed|Cannot find context|Inspected target navigated/i.test(err.message);
        if (!transient || attempt > 30) throw err;
        await sleep(200);
      }
    }
  }

  async function waitFor(expr, ms = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evaluate(expr)) return true;
      await sleep(80);
    }
    return false;
  }

  async function shot(file) {
    const png = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(png.data, 'base64'));
  }

  await send('Runtime.enable');
  await send('Page.enable');
  if (mobile) {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: scale, mobile: true,
      screenWidth: width, screenHeight: height,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
  await send('Page.navigate', { url });
  await sleep(600);

  async function close() {
    try { await send('Browser.close'); } catch { /* уже закрыт */ }
    try { child.kill(); } catch { /* уже мёртв */ }
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* позже */ }
  }

  return { send, evaluate, waitFor, shot, close, errors, sleep };
}
