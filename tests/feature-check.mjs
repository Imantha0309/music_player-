import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'http://127.0.0.1:8765/index.html';
const WAV_B64 = fs.readFileSync(fileURLToPath(new URL('./fixtures/tiny-song.mp3', import.meta.url))).toString('base64');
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
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout ${method}`)); } }, 12000);
  });
}

async function ev(expression) {
  const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function waitFor(expression, label, timeout = 8000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await ev(expression);
    if (last) return true;
    await sleep(100);
  }
  throw new Error(`timeout ${label}; last=${JSON.stringify(last)}`);
}

async function clickRow(title) {
  await ev(`[...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === ${JSON.stringify(title)})?.click()`);
}

async function main() {
  await connect();
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await send('Emulation.setEmulatedMedia', {features: []});
  await send('Page.navigate', {url: BASE});
  await sleep(1000);
  await ev(`localStorage.removeItem('musicbox-v1'); location.reload()`);
  await sleep(1000);
  await waitFor(`!!document.getElementById('list')`, 'fresh app');

  // Add link: error state first, then loading/success on a valid link.
  await ev(`document.getElementById('url').value='not-a-link'; document.getElementById('addForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`);
  check('link input shows an error for bad links', await ev(`document.getElementById('addForm').classList.contains('is-error')`));
  await ev(`document.getElementById('url').value='https://youtu.be/aqz-KE-bpKQ'; document.getElementById('addForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`);
  await waitFor(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.length === 1`, 'link added');
  check('add YouTube link keeps link in library', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).songs[0].id === 'aqz-KE-bpKQ'`));
  await waitFor(`document.getElementById('addForm').classList.contains('is-success')`, 'link success state');
  check('link input settles into a success state', await ev(`document.getElementById('addForm').classList.contains('is-success')`));

  // Add file.
  await ev(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(1024)], 'my-song.mp3', {type: 'audio/mpeg'}));
    const input = document.getElementById('fileInput');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await waitFor(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.title === 'my-song')`, 'file added');
  check('add my file stores metadata', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.type === 'file')`));

  // Search.
  await ev(`(() => { const s = document.getElementById('search'); s.value='my-song'; s.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  check('search filters list', await ev(`document.querySelectorAll('.track-main').length === 1`), await ev(`document.querySelectorAll('.track-main').length`));
  await ev(`(() => { const s = document.getElementById('search'); s.value=''; s.dispatchEvent(new Event('input',{bubbles:true})); })()`);

  // Favourite.
  await ev(`(() => {
    const row = [...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'my-song');
    row.nextElementSibling.querySelector('[title="Add favourite"]').click();
  })()`);
  check('favourite toggles and saves', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.find(s => s.title === 'my-song').fav === true`));

  // Rename.
  await ev(`window.prompt = () => 'Renamed tune'`);
  await ev(`(() => {
    const row = [...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'my-song');
    row.nextElementSibling.querySelector('[title="Rename"]').click();
  })()`);
  check('rename updates saved title', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.title === 'Renamed tune')`));

  // Playlist create + add.
  await ev(`window.prompt = () => 'Road trip'; document.getElementById('newList').click()`);
  const listId = await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).lists[0].id`);
  await ev(`(() => { const v = document.getElementById('view'); v.value = 'all'; v.dispatchEvent(new Event('change', {bubbles: true})); })()`);
  await ev(`(() => {
    const row = [...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'Renamed tune');
    const select = row.nextElementSibling.querySelector('.track-add');
    select.value = ${JSON.stringify(listId)};
    select.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  check('playlist add stores song id', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).lists[0].songs.length === 1`));
  await ev(`(() => { const v = document.getElementById('view'); v.value = ${JSON.stringify(listId)}; v.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  check('playlist view shows its song', await ev(`document.querySelectorAll('.track-main').length === 1 && document.querySelector('.track-title').textContent === 'Renamed tune'`));

  // Delete playlist.
  await ev(`window.confirm = () => true; document.getElementById('delList').click()`);
  check('delete playlist keeps library songs', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).lists.length === 0 && JSON.parse(localStorage.getItem('musicbox-v1')).songs.length === 2`));

  // Shuffle + repeat.
  await ev(`document.getElementById('shuffle').click(); document.getElementById('repeat').click(); document.getElementById('repeat').click()`);
  const settings = await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).settings`);
  check('shuffle and repeat persist', settings.shuffle === true && settings.repeat === 2, JSON.stringify(settings));

  // Optional UI sounds.
  await ev(`document.getElementById('soundToggle').click()`);
  check('UI sounds can be enabled and persist', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).settings.uiSound === true && document.getElementById('soundToggle').getAttribute('aria-pressed') === 'true'`));
  await ev(`document.getElementById('soundToggle').click()`);
  check('UI sounds can be turned back off', await ev(`JSON.parse(localStorage.getItem('musicbox-v1')).settings.uiSound === false`));

  // Restore a backup that contains a file blob.
  await ev(`(async () => {
    const payload = {
      version: 2,
      songs: [{id: 'file-restored', type: 'file', fileId: 'file-restored', name: 'restored.mp3', title: 'Restored tune', author: 'audio/mpeg', fav: false, duration: 0}],
      lists: [],
      settings: {volume: 65, repeat: 0, shuffle: false},
      files: [{id: 'file-restored', name: 'restored.mp3', mime: 'audio/mpeg', data: 'data:audio/mpeg;base64,${WAV_B64}'}]
    };
    const dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify(payload)], 'backup.json', {type: 'application/json'}));
    const input = document.getElementById('importFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  await waitFor(`JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.id === 'file-restored')`, 'restore completes');
  const restored = await ev(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('musicbox-files-v1', 1);
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
    });
    const rec = await new Promise(resolve => {
      const req = db.transaction('files', 'readonly').objectStore('files').get('file-restored');
      req.onsuccess = () => resolve(req.result);
    });
    db.close();
    return {hasSong: JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.id === 'file-restored'), hasBlob: !!rec?.blob, message: document.getElementById('msg').textContent};
  })()`);
  check('restore brings back file metadata and blob', restored.hasSong && restored.hasBlob, JSON.stringify(restored));

  // Delete from library.
  await ev(`window.confirm = () => true`);
  await ev(`(() => {
    const row = [...document.querySelectorAll('.track-main')].find(r => r.querySelector('.track-title')?.textContent === 'Restored tune');
    row.nextElementSibling.querySelector('[title="Delete from library"]').click();
  })()`);
  await waitFor(`!JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.id === 'file-restored')`, 'delete completes');
  check('delete removes song from library', await ev(`!JSON.parse(localStorage.getItem('musicbox-v1')).songs.some(s => s.id === 'file-restored')`));

  console.log('\nCONSOLE ERRORS:');
  console.log(errors.length ? errors.join('\n') : 'none');
  check('no console errors during feature checks', errors.length === 0, errors.join(' | '));
  console.log(`\n${failures.length ? `FAILED: ${failures.join(', ')}` : 'ALL FEATURE CHECKS PASSED'}`);
  ws.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(err => { console.error('HARNESS ERROR', err, errors.join('\n')); process.exit(2); });
