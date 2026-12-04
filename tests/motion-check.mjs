import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const WAV_B64 = fs.readFileSync(fileURLToPath(new URL('./fixtures/tiny-song.mp3', import.meta.url))).toString('base64');
const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({id: n, method, params})); });
const ev = async expression => (await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})).result.result.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await send('Runtime.enable');

// Replace the test file's bytes with real audio, then reload.
await ev(`(async () => {
  const s = JSON.parse(localStorage.getItem('musicbox-v1')).songs.find(x => x.type === 'file');
  const blob = await (await fetch('data:audio/wav;base64,${WAV_B64}')).blob();
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('musicbox-files-v1', 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  await new Promise((resolve, reject) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put({id: s.fileId, name: s.name, mime: 'audio/mpeg', blob, created: Date.now()}); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  db.close();
  location.reload();
})()`);
await sleep(1400);

// Pick a local file and start it with a trusted click.
await ev(`(() => { const v = document.getElementById('view'); v.value = 'all'; v.dispatchEvent(new Event('change', {bubbles: true})); })()`);
const row = await ev(`(() => {
  const r = [...document.querySelectorAll('.track-main')].find(x => x.querySelector('.track-title')?.textContent === 'Renamed tune') || [...document.querySelectorAll('.track-main')].find(x => !x.closest('li').classList.contains('offline'));
  if (!r) return null;
  r.scrollIntoView({block: 'center'});
  const b = r.getBoundingClientRect();
  return {x: b.left + b.width / 2, y: b.top + b.height / 2};
})()`);
if (!row) throw new Error('no playable row');
await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: row.x, y: row.y, button: 'left', clickCount: 1});
await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: row.x, y: row.y, button: 'left', clickCount: 1});
await sleep(900);
const playing = await ev(`(() => ({
  arm: getComputedStyle(document.getElementById('tonearm')).getPropertyValue('--arm-angle').trim(),
  lift: getComputedStyle(document.getElementById('tonearmLift')).transform,
  animations: document.getElementById('labelDisc').getAnimations().map(a => ({state: a.playState, rate: a.playbackRate}))
}))()`);

const playPos = await ev(`(() => { const b = document.getElementById('play'); b.scrollIntoView({block: 'center'}); const r = b.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()`);
await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: playPos.x, y: playPos.y, button: 'left', clickCount: 1});
await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: playPos.x, y: playPos.y, button: 'left', clickCount: 1});
await sleep(900);
const paused = await ev(`(() => ({
  arm: getComputedStyle(document.getElementById('tonearm')).getPropertyValue('--arm-angle').trim(),
  lift: getComputedStyle(document.getElementById('tonearmLift')).transform,
  animations: document.getElementById('labelDisc').getAnimations().map(a => ({state: a.playState, rate: a.playbackRate}))
}))()`);
console.log(JSON.stringify({playing, paused}, null, 2));
const playAngle = parseFloat(playing.arm);
const pauseAngle = parseFloat(paused.arm);
const ok = playAngle >= 9 && playAngle <= 31 && Math.abs(pauseAngle) < 1 && playing.animations.some(a => a.state === 'running') && paused.animations.some(a => a.state === 'paused' || a.rate === 0);
console.log(ok ? 'PASS tonearm + spin states' : 'FAIL tonearm + spin states');
ws.close();
process.exit(ok ? 0 : 1);
