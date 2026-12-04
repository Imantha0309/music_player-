const fs = await import('node:fs');
const { fileURLToPath } = await import('node:url');
const WAV_B64 = fs.readFileSync(fileURLToPath(new URL('./fixtures/tiny-song.mp3', import.meta.url))).toString('base64');
const BASE = 'http://127.0.0.1:8765/index.html';
const failures = [];
const notes = [];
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
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const {resolve, reject} = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
    }
  };
}

function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({id, method, params}));
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject});
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout ${method}`)); } }, 15000);
  });
}

async function ev(expression) {
  const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function waitFor(expression, label, timeout = 9000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await ev(expression);
    if (last) return true;
    await sleep(100);
  }
  throw new Error(`timeout ${label}; last=${JSON.stringify(last)}`);
}

async function click(selector) {
  const pos = await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  if (!pos) throw new Error(`missing ${selector}`);
  await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
  await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
}

async function clickRow(title) {
  const pos = await ev(`(() => { const r = [...document.querySelectorAll('.track-main')].find(x => x.querySelector('.track-title')?.textContent === ${JSON.stringify(title)}); if (!r) return null; r.scrollIntoView({block:'center'}); const b = r.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2}; })()`);
  if (!pos) throw new Error(`missing row ${title}`);
  await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
  await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
}

async function inkPixels() {
  return ev(`(() => { const c=document.getElementById('ink'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>0)n++; return n; })()`);
}

async function main() {
  await connect();
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await send('Emulation.setEmulatedMedia', {features: []});
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
  await send('Page.addScriptToEvaluateOnNewDocument', {source: `
    window.__calls = {persist: 0, wake: 0};
    const persist = navigator.storage?.persist?.bind(navigator.storage);
    if (persist) navigator.storage.persist = function () { window.__calls.persist++; return persist(); };
    const wake = navigator.wakeLock?.request?.bind(navigator.wakeLock);
    if (wake) navigator.wakeLock.request = function (type) { window.__calls.wake++; return wake(type); };
  `});

  // Fresh-ish page with a real playable file so Media Session / wake lock can be observed.
  await send('Page.navigate', {url: BASE});
  await sleep(1000);
  await ev(`(async () => {
    const saved = JSON.parse(localStorage.getItem('musicbox-v1') || '{"songs":[],"lists":[],"settings":{}}');
    let s = saved.songs.find(x => x.type === 'file');
    if (!s) { s = {id:'file-gap',type:'file',fileId:'file-gap',name:'gap.mp3',title:'Gap tune',author:'audio/mpeg',fav:false,duration:0}; saved.songs.unshift(s); }
    s.title = 'Gap tune';
    localStorage.setItem('musicbox-v1', JSON.stringify(saved));
    const blob = await (await fetch('data:audio/wav;base64,${WAV_B64}')).blob();
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('musicbox-files-v1',1); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
    await new Promise((resolve, reject) => { const tx=db.transaction('files','readwrite'); tx.objectStore('files').put({id:s.fileId,name:s.name,mime:'audio/mpeg',blob,created:Date.now()}); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
    db.close();
    location.reload();
  })()`);
  await sleep(1200);
  await waitFor(`[...document.querySelectorAll('.track-main')].some(r => r.querySelector('.track-title')?.textContent === 'Gap tune' && !r.closest('li').classList.contains('offline'))`, 'gap file available');

  await clickRow('Gap tune');
  await sleep(900);
  const media = await ev(`({
    title: navigator.mediaSession?.metadata?.title || null,
    state: navigator.mediaSession?.playbackState || null,
    calls: window.__calls,
    hasWakeLock: !!navigator.wakeLock?.request,
    playing: !document.getElementById('audio').paused
  })`);
  check('Media Session metadata set for local file', media.title === 'Gap tune', JSON.stringify(media));
  check('Media Session playback state playing', media.state === 'playing', String(media.state));
  check('persistent storage was requested', media.calls.persist >= 1, JSON.stringify(media.calls));
  if (media.hasWakeLock) check('wake lock requested while playing', media.calls.wake >= 1, JSON.stringify(media.calls));
  else notes.push('Wake Lock API unavailable in this browser; clean-view fallback used.');

  // Touch-generated press draws ink.
  await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});
  const t = await ev(`(() => { const b=document.getElementById('next'); b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  await send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: t.x, y: t.y, id: 1}]});
  await send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  await sleep(130);
  check('touch press draws ink wave', (await inkPixels()) > 0);
  await send('Emulation.setTouchEmulationEnabled', {enabled: false});
  await sleep(1000);

  // Screensaver keeps YouTube player in the corner.
  const ytTitle = await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.find(s => s.type === 'yt')?.title || null`);
  if (ytTitle) {
    await ev(`(() => { const v=document.getElementById('view'); v.value='all'; v.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await clickRow(ytTitle);
    await sleep(1200);
    await click('#appMenuBtn');
    await click('#saverBtn');
    await sleep(400);
    const corner = await ev(`(() => { const d=document.getElementById('ytDock'); const cs=getComputedStyle(d); const r=d.getBoundingClientRect(); return {hidden:d.hidden,position:cs.position,right:innerWidth-r.right,bottom:innerHeight-r.bottom,w:r.width,h:r.height,saver:document.body.classList.contains('screensaver')}; })()`);
    check('saver shows YouTube player in corner', !corner.hidden && corner.saver && corner.position === 'fixed' && corner.right < 40 && corner.bottom < 40 && corner.w >= 200 && corner.h >= 200, JSON.stringify(corner));
    await click('#saverExit');
  } else {
    notes.push('No YouTube song available to test saver corner.');
  }

  // Reduced motion: no spin animation and no waves.
  await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await send('Page.reload');
  await sleep(1200);
  await waitFor(`[...document.querySelectorAll('.track-title')].some(r => r.textContent === 'Gap tune')`, 'reduced-motion reload');
  await clickRow('Gap tune');
  await sleep(600);
  const reduced = await ev(`({animations: document.getElementById('recordDisc').getAnimations().length, arm:getComputedStyle(document.getElementById('tonearm')).getPropertyValue('--arm-angle').trim()})`);
  check('reduced motion skips record spin animation', reduced.animations === 0, JSON.stringify(reduced));
  await ev(`document.getElementById('play').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:100,clientY:300,pointerId:9}))`);
  await sleep(130);
  check('reduced motion suppresses waves on touch/keyboard-equivalent press', (await inkPixels()) === 0);

  console.log('\nNOTES:');
  console.log(notes.length ? notes.join('\n') : 'none');
  console.log('\nCONSOLE ERRORS:');
  console.log(errors.length ? errors.join('\n') : 'none');
  check('no console errors in gap checks', errors.length === 0, errors.join(' | '));
  console.log(`\n${failures.length ? `FAILED: ${failures.join(', ')}` : 'ALL GAP CHECKS PASSED'}`);
  ws.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(err => { console.error('HARNESS ERROR', err, errors.join('\n')); process.exit(2); });
