import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'http://127.0.0.1:8765/index.html';
const WAV = fileURLToPath(new URL('./fixtures/tiny-song.mp3', import.meta.url));
const failures = [];
let errors = [];
let seq = 0;
const pending = new Map();
let ws;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures.push(name);
}

async function connect() {
  const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const target = targets.find(t => t.type === 'page');
  if (!target) throw new Error('No Chrome page target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const {resolve, reject} = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(`console: ${msg.params.args.map(a => a.value || a.description || '').join(' ')}`);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(`exception: ${msg.params.exceptionDetails.text} ${msg.params.exceptionDetails.exception?.description || ''}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`log: ${msg.params.entry.text}`);
    }
  };
}

function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({id, method, params}));
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject});
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }
    }, 15000);
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function waitFor(expression, timeout = 8000, label = expression) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await evaluate(expression);
      if (last) return true;
    } catch (err) {
      last = `error: ${err.message}`;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(last)}; title=${JSON.stringify(await evaluate("document.getElementById('title')?.textContent"))}; saved=${JSON.stringify(await evaluate("localStorage.getItem('musicbox-v1')"))}`);
}

async function navigate() {
  await send('Page.navigate', {url: BASE});
  await waitFor("document.readyState === 'complete' && !!document.getElementById('list')", 10000, 'app load');
  await sleep(700);
}

async function click(selector) {
  const pos = await evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    e.scrollIntoView({block: 'center', inline: 'nearest'});
    const r = e.getBoundingClientRect();
    return {x: r.left + r.width / 2, y: r.top + r.height / 2};
  })()`);
  if (!pos) throw new Error(`Missing element ${selector}`);
  await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
  await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
}

async function countInkPixels() {
  return evaluate(`(() => {
    const c = document.getElementById('ink');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  })()`);
}

async function main() {
  await connect();
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('DOM.enable');

  // 1. Baseline + migration of the old localStorage key.
  errors = [];
  await navigate();
  await evaluate(`localStorage.setItem('musicbox-v1', JSON.stringify({
    songs: [{id: 'dQw4w9WgXcQ', title: 'Old saved song', author: 'Old artist', fav: true}],
    lists: [{id: 'pl-old', name: 'Old list', songs: ['dQw4w9WgXcQ']}]
  }))`);
  await send('Page.reload');
  await sleep(500);
  await waitFor("[...document.querySelectorAll('.track-title')].some(n => n.textContent === 'Old saved song')", 10000, 'migrated library');
  check('old musicbox-v1 data survives load', await evaluate(`[...document.querySelectorAll('.track-title')].some(n => n.textContent === 'Old saved song')`));
  check('old playlist survives', await evaluate(`[...document.getElementById('view').options].some(o => o.text.includes('Old list'))`));
  check('favourite survives', await evaluate(`!!document.querySelector('.icon-btn[title="Remove favourite"]')`));

  // 2. Look + accessibility basics.
  const look = await evaluate(`(() => {
    const t = document.getElementById('title');
    return {
      bg: getComputedStyle(document.body).backgroundColor,
      titleSize: parseFloat(getComputedStyle(t).fontSize),
      w: innerWidth, h: innerHeight,
      inkPointer: getComputedStyle(document.getElementById('ink')).pointerEvents,
      pageZ: getComputedStyle(document.getElementById('page')).zIndex,
      canvasZ: getComputedStyle(document.getElementById('ink')).zIndex,
      dialHidden: document.getElementById('dialMenu').hidden,
      selectLabel: document.getElementById('view').getAttribute('aria-label'),
      seekLabel: document.getElementById('seek').getAttribute('aria-label')
    };
  })()`);
  check('luxury cream background', look.bg === 'rgb(247, 232, 220)', look.bg);
  const expectedTitle = Math.max(28, Math.min(look.w * 0.027, 40));
  check('title uses requested clamp', Math.abs(look.titleSize - expectedTitle) < 1, `${look.titleSize}px vs ${expectedTitle.toFixed(1)}px`);
  check('ink canvas is non-interactive', look.inkPointer === 'none');
  check('canvas sits behind controls', Number(look.pageZ) > Number(look.canvasZ), `page ${look.pageZ} > canvas ${look.canvasZ}`);
  check('dial starts closed', look.dialHidden === true);
  check('playlist select has accessible name', /playlist/i.test(look.selectLabel || ''));
  check('seek slider has accessible name', /seek/i.test(look.seekLabel || ''));

  // 3. Ink waves: pointer and keyboard, one canvas, fade away.
  await evaluate(`document.getElementById('play').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, clientX: 80, clientY: 300, pointerId: 1}))`);
  await sleep(130);
  const waveDuring = await countInkPixels();
  check('pointer press draws ink wave', waveDuring > 0, `${waveDuring} pixels`);
  await sleep(1000);
  check('ink wave disappears by ~900ms', (await countInkPixels()) === 0);
  await evaluate(`(() => { const b = document.getElementById('next'); b.focus(); b.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})); })()`);
  await sleep(130);
  check('keyboard press draws ink wave', (await countInkPixels()) > 0);

  // 4. Add a real playable local file through the hidden file input.
  await evaluate(`(() => {
    const input = document.getElementById('fileInput');
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(24044)], 'tiny-song.mp3', {type: 'audio/mpeg'}));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await waitFor("document.getElementById('title').textContent === 'tiny-song'", 8000, 'file added');
  check('local file metadata appears', await evaluate(`document.getElementById('title').textContent === 'tiny-song'`));
  check('local file uses blob URL', await evaluate(`document.getElementById('audio').getAttribute('src').startsWith('blob:')`));
  check('storage shows file usage', await evaluate(`/My files [1-9]/.test(document.getElementById('storage').textContent)`), await evaluate(`document.getElementById('storage').textContent`));

  // Put real audio bytes into the stored blob via IndexedDB replacement, then reload.
  await evaluate(`(async () => {
    const song = JSON.parse(localStorage.getItem('musicbox-v1')).songs.find(s => s.type === 'file');
    const res = await fetch('data:audio/wav;base64,' + '${fs.readFileSync(WAV).toString('base64')}');
    const blob = await res.blob();
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('musicbox-files-v1', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({id: song.id, name: 'tiny-song.mp3', mime: 'audio/mpeg', blob, created: Date.now()});
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    location.reload();
  })()`);
  await waitFor("[...document.querySelectorAll('.track-main')].some(r => r.querySelector('.track-title')?.textContent === 'tiny-song' && !r.closest('li').classList.contains('offline'))", 10000, 'file available after reload');
  await evaluate(`[...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'tiny-song')?.click()`);
  await sleep(400);
  if (await evaluate(`document.getElementById('audio').paused`)) await click('#play');
  await waitFor("document.getElementById('audio').currentTime > 0.05", 8000, 'audio playback');
  check('local file plays from IndexedDB after reload', await evaluate(`document.getElementById('audio').currentTime > 0.05 && !document.getElementById('audio').paused`));

  // 5. Tonearm drag seeks.
  const armSeek = await evaluate(`(() => {
    const svg = document.getElementById('deck');
    const base = Math.atan2(104 - 54, 286 - 180) * 180 / Math.PI;
    const swing = Math.atan2(160 - 54, 230 - 180) * 180 / Math.PI - base;
    const theta = 0.7 * swing;
    const raw = (base + theta) * Math.PI / 180;
    const len = Math.hypot(106, 50);
    const x = 180 + Math.cos(raw) * len;
    const y = 54 + Math.sin(raw) * len;
    const pt = svg.createSVGPoint(); pt.x = x; pt.y = y;
    const screen = pt.matrixTransform(svg.getScreenCTM());
    const hit = document.getElementById('tonearmHit');
    const opts = {bubbles: true, clientX: screen.x, clientY: screen.y, pointerId: 7};
    hit.dispatchEvent(new PointerEvent('pointerdown', opts));
    hit.dispatchEvent(new PointerEvent('pointermove', opts));
    hit.dispatchEvent(new PointerEvent('pointerup', opts));
    return {value: Number(document.getElementById('seek').value), current: document.getElementById('audio').currentTime, duration: document.getElementById('audio').duration};
  })()`);
  check('tonearm drag seeks near 70%', armSeek.value > 620 && armSeek.value < 780, JSON.stringify(armSeek));

  // 6. Screen saver clean view + idle fade.
  await click('#appMenuBtn');
  await click('#saverBtn');
  await sleep(250);
  check('screen saver class applied', await evaluate(`document.body.classList.contains('screensaver')`));
  check('screen saver UI visible', await evaluate(`!document.getElementById('saverUI').hidden`));
  check('library hidden in saver', await evaluate(`getComputedStyle(document.getElementById('library')).display === 'none'`));
  check('saver controls start visible', await evaluate(`!document.getElementById('saverControls').classList.contains('fade')`));
  await sleep(3300);
  check('saver controls fade after 3s', await evaluate(`document.getElementById('saverControls').classList.contains('fade')`));
  await evaluate(`document.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, clientX: 10, clientY: 10, pointerId: 2}))`);
  check('saver controls return on movement', await evaluate(`!document.getElementById('saverControls').classList.contains('fade')`));
  await click('#saverExit');
  check('saver exits', await evaluate(`!document.body.classList.contains('screensaver')`));

  // 7. PWA assets are cached.
  const pwa = await evaluate(`(async () => {
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const cache = await caches.open(keys.find(k => k.startsWith('musicbox-v')));
    const hit = await cache.match('./assets/fonts/ui.woff2');
    return {controlled: !!navigator.serviceWorker.controller, keys, font: !!hit};
  })()`);
  check('service worker controls the page', pwa.controlled, JSON.stringify(pwa.keys));
  check('self-hosted font is cached', pwa.font);

  // 8. YouTube player is official, small, uncovered, and dimensions are valid.
  await evaluate(`document.getElementById('url').value = 'https://youtu.be/aqz-KE-bpKQ'; document.getElementById('addForm').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));`);
  await sleep(2500);
  const yt = await evaluate(`(() => {
    const dock = document.getElementById('ytDock');
    const box = document.getElementById('yt').getBoundingClientRect();
    return {hidden: dock.hidden, w: box.width, h: box.height, canvasZ: Number(getComputedStyle(document.getElementById('ink')).zIndex), dockZ: Number(getComputedStyle(dock).zIndex)};
  })()`);
  check('YouTube dock shown for YouTube song', yt.hidden === false);
  check('YouTube player at least 200x200', yt.w >= 200 && yt.h >= 200, `${yt.w}x${yt.h}`);
  check('ink canvas never above YouTube player', yt.canvasZ < yt.dockZ, `canvas ${yt.canvasZ} < dock ${yt.dockZ}`);

  // 9. Offline: reload from service worker, file plays, YouTube greys out.
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.track-main')];
    rows.find(r => r.querySelector('.track-title')?.textContent === 'tiny-song')?.click();
  })()`);
  await sleep(500);
  await send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0});
  await send('Page.reload');
  await sleep(500);
  await waitFor("[...document.querySelectorAll('.track-main')].some(r => r.querySelector('.track-title')?.textContent === 'tiny-song' && !r.closest('li').classList.contains('offline'))", 10000, 'file available offline');
  await evaluate(`[...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'tiny-song')?.click()`);
  await sleep(400);
  check('library opens offline', await evaluate(`!!document.getElementById('list') && document.querySelectorAll('.track-main').length >= 2`));
  const offlineRow = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.track-main')].find(r => /Old saved song|YouTube song|Big Buck Bunny/.test(r.textContent));
    return row ? {offline: row.closest('li').classList.contains('offline'), detail: row.querySelector('.track-detail').textContent} : null;
  })()`);
  check('YouTube row greyed offline', !!offlineRow?.offline, JSON.stringify(offlineRow));
  check('YouTube row says Needs internet', /Needs internet/.test(offlineRow?.detail || ''), offlineRow?.detail);
  if (await evaluate(`document.getElementById('audio').paused`)) await click('#play');
  await waitFor("document.getElementById('audio').currentTime > 0.05", 8000, 'offline audio');
  check('local file plays after reload with network off', await evaluate(`!document.getElementById('audio').paused && document.getElementById('audio').currentTime > 0.05`));

  // 10. Responsive checks.
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
  await sleep(500);
  const desktop = await evaluate(`(() => {
    const r = document.getElementById('turntable').getBoundingClientRect();
    return {left: r.left, width: r.width, scrollWidth: document.documentElement.scrollWidth, inner: innerWidth, title: parseFloat(getComputedStyle(document.getElementById('title')).fontSize)};
  })()`);
  check('1440px: record sits in the left column', desktop.left >= 0 && desktop.left < 420, JSON.stringify(desktop));
  check('1440px: no horizontal overflow', desktop.scrollWidth <= desktop.inner + 1, `${desktop.scrollWidth}/${desktop.inner}`);
  await send('Emulation.setDeviceMetricsOverride', {width: 360, height: 740, deviceScaleFactor: 2, mobile: true});
  await sleep(500);
  const mobile = await evaluate(`(() => {
    const r = document.getElementById('turntable').getBoundingClientRect();
    return {left: r.left, right: innerWidth - r.right, width: r.width, scrollWidth: document.documentElement.scrollWidth, inner: innerWidth, title: parseFloat(getComputedStyle(document.getElementById('title')).fontSize)};
  })()`);
  check('360px: record centred', Math.abs(mobile.left - mobile.right) < 12, JSON.stringify(mobile));
  check('360px: no horizontal overflow', mobile.scrollWidth <= mobile.inner + 1, `${mobile.scrollWidth}/${mobile.inner}`);
  check('title scales down on phone', mobile.title < desktop.title, `${mobile.title} vs ${desktop.title}`);

  // 11. Reduced motion.
  await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await send('Page.reload');
  await sleep(500);
  await waitFor("[...document.querySelectorAll('.track-title')].some(n => n.textContent === 'tiny-song')", 10000, 'reduced motion reload');
  await evaluate(`document.getElementById('play').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, clientX: 100, clientY: 300, pointerId: 3}))`);
  await sleep(130);
  check('reduced motion suppresses ink waves', (await countInkPixels()) === 0);

  const appErrors = errors.filter(e => !/youtube|iframe_api|noembed|www\.google|gstatic|failed to load resource/i.test(e));
  console.log('\nCONSOLE ERRORS (all):');
  console.log(errors.length ? errors.join('\n') : 'none');
  check('no app console errors', appErrors.length === 0, appErrors.join(' | '));

  console.log(`\n${failures.length ? `FAILED: ${failures.join(', ')}` : 'ALL CHECKS PASSED'}`);
  ws.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(err => {
  console.error('HARNESS ERROR', err);
  console.error('Console errors:', errors.join('\n'));
  process.exit(2);
});
