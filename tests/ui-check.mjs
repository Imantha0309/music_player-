import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'http://127.0.0.1:8765/index.html';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const WAV_B64 = fs.readFileSync(fileURLToPath(new URL('./fixtures/tiny-song.mp3', import.meta.url))).toString('base64');
const SHOTS = `${ROOT}screenshots/`;
const SINHALA = 'ගීතයක් සඳහා දීර්ඝ සිංහල නාමයක් පරීක්ෂා කිරීම සඳහා';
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

async function clickPos(pos) {
  if (!pos) throw new Error('missing click target');
  await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
  await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1});
}

async function clickSelector(selector, scroll = false) {
  const pos = await ev(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return null;
    ${scroll ? "e.scrollIntoView({block:'center'});" : ''}
    const r = e.getBoundingClientRect();
    return {x: r.left + r.width / 2, y: r.top + r.height / 2};
  })()`);
  await clickPos(pos);
}

async function clickRow(title) {
  const pos = await ev(`(() => {
    const r = [...document.querySelectorAll('.track-main')].find(x => x.querySelector('.track-title')?.textContent === ${JSON.stringify(title)});
    if (!r) return null;
    r.scrollIntoView({block: 'center'});
    const b = r.getBoundingClientRect();
    return {x: b.left + b.width / 2, y: b.top + b.height / 2};
  })()`);
  await clickPos(pos);
}

async function shot(name) {
  fs.mkdirSync(SHOTS, {recursive: true});
  const r = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
  const path = `${SHOTS}${name}.png`;
  fs.writeFileSync(path, Buffer.from(r.data, 'base64'));
  return path;
}

async function viewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile});
  await sleep(450);
}

async function setTheme(theme) {
  await ev(`(() => {
    const s = JSON.parse(localStorage.getItem('musicbox-v1') || '{}');
    s.settings = {...(s.settings || {}), theme: ${JSON.stringify(theme)}};
    localStorage.setItem('musicbox-v1', JSON.stringify(s));
    location.reload();
  })()`);
  await waitFor('!!document.getElementById("title")', 'theme reload');
  await sleep(600);
}

async function tokens() {
  return ev(`(() => {
    const cs = getComputedStyle(document.documentElement);
    const names = ['--cream','--blush','--ivory','--cocoa','--espresso','--taupe','--copper','--orange','--apricot','--veil','--bg','--surface','--ink'];
    return Object.fromEntries(names.map(n => [n, cs.getPropertyValue(n).trim()]));
  })()`);
}

async function main() {
  fs.mkdirSync(SHOTS, {recursive: true});
  await connect();
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await send('Emulation.setEmulatedMedia', {features: []});
  await viewport(1808, 870);

  await send('Page.navigate', {url: BASE});
  await sleep(900);
  await ev(`(async () => {
    localStorage.setItem('musicbox-v1', JSON.stringify({
      songs: [
        {id:'file-ui', type:'file', fileId:'file-ui', name:'ui.mp3', title:${JSON.stringify(SINHALA)}, author:'Sinhala check', fav:false, duration:3},
        {id:'aqz-KE-bpKQ', type:'yt', title:'YouTube sample', author:'', fav:false, duration:0}
      ],
      lists: [],
      settings: {volume:80, repeat:0, shuffle:false, theme:'light'}
    }));
    const blob = await (await fetch('data:audio/wav;base64,${WAV_B64}')).blob();
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('musicbox-files-v1',1); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
    await new Promise((resolve, reject) => { const tx=db.transaction('files','readwrite'); tx.objectStore('files').put({id:'file-ui',name:'ui.mp3',mime:'audio/mpeg',blob,created:Date.now()}); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
    db.close();
    location.reload();
  })()`);
  await sleep(1200);
  await waitFor(`[...document.querySelectorAll('.track-title')].some(r => r.textContent === ${JSON.stringify(SINHALA)})`, 'seeded library');

  // Palette.
  const light = await tokens();
  check('light tokens match the brief', Object.entries({
    '--cream':'#F7E8DC','--blush':'#F2D5C2','--ivory':'#FFF9F4','--cocoa':'#66391F',
    '--espresso':'#28170F','--taupe':'#8C7465','--copper':'#B77A43','--orange':'#F28B32',
    '--apricot':'#F6A36D','--veil':'rgba(102,57,31,.16)'
  }).every(([k, v]) => light[k] === v), JSON.stringify(light));
  check('luxury cream background is applied', await ev(`getComputedStyle(document.body).backgroundColor`) === 'rgb(247, 232, 220)');

  // Header, title, type.
  const head = await ev(`(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    const brand = r('.brand'), nav = r('.main-nav'), actions = r('.top-actions');
    const navEl = document.querySelector('.main-nav');
    const h = document.getElementById('title');
    const cs = getComputedStyle(h);
    const artist = getComputedStyle(document.getElementById('author'));
    return {
      brandLeft: Math.round(brand.left), navCenter: Math.round(nav.left + nav.width / 2), mid: Math.round(innerWidth / 2),
      actionsRight: Math.round(innerWidth - actions.right),
      tooltip: h.title, clamp: String(cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp')),
      titleSerif: /Georgia|serif/i.test(cs.fontFamily),
      lineRatio: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
      artistMono: /DMMono|mono/i.test(artist.fontFamily),
      navFixed: getComputedStyle(navEl).position
    };
  })()`);
  check('header has logo left, centred nav, actions right', head.brandLeft < 160 && head.actionsRight < 160 && Math.abs(head.brandLeft - head.actionsRight) < 40 && Math.abs(head.navCenter - head.mid) < 12, JSON.stringify(head));
  check('title keeps full text in tooltip and two-line clamp', head.clamp === '2' && head.tooltip.length > 10, JSON.stringify({clamp: head.clamp, tooltip: head.tooltip}));
  check('song title uses a classic serif face', head.titleSerif, JSON.stringify(head.titleSerif));
  check('title line-height is 1.3', Math.abs(head.lineRatio - 1.3) < .02, String(head.lineRatio));
  check('artist uses monospace', head.artistMono);
  check('top nav is not fixed on desktop', head.navFixed !== 'fixed', head.navFixed);

  // Luxury hero and permanent link input.
  const luxury = await ev(`(() => {
    const hero = document.querySelector('.hero');
    const form = document.getElementById('addForm');
    const r = form.getBoundingClientRect();
    const wave = document.querySelector('.flow-wave');
    const menu = document.getElementById('appMenu');
    return {
      eyebrow: document.querySelector('.eyebrow span').textContent.trim(),
      heroName: document.querySelector('.hero-name').textContent.trim(),
      subtitle: document.querySelector('.hero-subtitle').textContent.trim(),
      inputVisible: r.width > 200 && r.height > 20 && getComputedStyle(form).display !== 'none',
      inputTop: Math.round(r.top),
      flowWaves: document.querySelectorAll('.flow-wave').length,
      flowAsset: wave?.getAttribute('src'),
      wavesBelowControls: document.querySelector('.flow-waves').getBoundingClientRect().top >= document.getElementById('controls').getBoundingClientRect().bottom - 1,
      appMenuHidden: menu.hidden,
      soundOff: document.getElementById('soundToggle').getAttribute('aria-pressed') === 'false',
      navLabels: [...document.querySelectorAll('.main-nav .nav-pill')].map(n => n.textContent.trim()),
      state: document.body.dataset.playerState
    };
  })()`);
  check('luxury hero copy is present', luxury.eyebrow === 'PLAY · RELAX · ENJOY' && luxury.heroName === 'My Music Box' && luxury.subtitle === 'Your Personal YouTube Music Player', JSON.stringify(luxury));
  check('YouTube input stays on the main screen', luxury.inputVisible && luxury.inputTop < 400, JSON.stringify(luxury));
  check('layered logo waves sit below the controls', luxury.flowWaves === 3 && luxury.wavesBelowControls && /logo-wave\.svg/.test(luxury.flowAsset || ''), JSON.stringify(luxury));
  check('header keeps only three main links', luxury.navLabels.join(',') === 'Home,Library,Playlists', JSON.stringify(luxury.navLabels));
  check('app menu starts closed and UI sounds default off', luxury.appMenuHidden && luxury.soundOff, JSON.stringify(luxury));
  check('player starts in idle state', luxury.state === 'idle', luxury.state);

  // Waves.
  const waves = await ev(`(() => {
    const svg = document.getElementById('waveSvg');
    const field = document.querySelector('.wave-field');
    const paths = [...svg.querySelectorAll('path')];
    return {
      count: paths.length,
      aria: field.getAttribute('aria-hidden'),
      pointer: getComputedStyle(field).pointerEvents,
      durations: paths.map(p => getComputedStyle(p).animationDuration),
      fills: paths.map(p => p.getAttribute('fill'))
    };
  })()`);
  check('layered SVG waves are decorative', waves.count === 4 && waves.aria === 'true' && waves.pointer === 'none', JSON.stringify(waves));
  check('wave loops are 18-30s transform animations', waves.durations.every(d => {
    const n = parseFloat(d);
    return n >= 18 && n <= 30;
  }), JSON.stringify(waves.durations));
  check('waves use warm peach/orange fills', waves.fills.some(f => f.includes('peach')) && waves.fills.some(f => f.includes('orange')), JSON.stringify(waves.fills));

  await ev(`(() => { Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'}); document.dispatchEvent(new Event('visibilitychange')); })()`);
  check('waves pause when the tab is hidden', await ev(`document.body.classList.contains('waves-paused')`));
  await ev(`(() => { Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'}); document.dispatchEvent(new Event('visibilitychange')); })()`);
  check('waves resume when the tab is visible', await ev(`!document.body.classList.contains('waves-paused')`));
  await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  check('reduced motion stills the waves', parseFloat(await ev(`getComputedStyle(document.querySelector('.wave-path')).animationDuration`)) < .01);
  await send('Emulation.setEmulatedMedia', {features: []});

  // Placeholders and asset comments.
  const declared = [
    'assets/images/logo-wave.svg','assets/images/vinyl-record.png','assets/images/vinyl-label.png',
    'assets/images/tonearm.png','assets/images/tonearm-base.png','assets/images/cover-fallback.png',
    'assets/icons/youtube.svg','assets/icons/app-192.png','assets/icons/app-512.png',
    'assets/fonts/ui.woff2','assets/fonts/mono.woff2'
  ];
  const missing = declared.filter(rel => !fs.existsSync(`${ROOT}${rel}`));
  check('every declared placeholder file exists', missing.length === 0, missing.join(', '));
  const html = fs.readFileSync(`${ROOT}index.html`, 'utf8');
  const css = fs.readFileSync(`${ROOT}app.css`, 'utf8');
  const readme = fs.readFileSync(`${ROOT}assets/README.md`, 'utf8');
  const htmlAssets = declared.filter(rel => !rel.startsWith('assets/fonts/') && rel !== 'assets/images/cover-fallback.png');
  check('HTML has an ASSET comment for each HTML asset', htmlAssets.filter(rel => !html.includes(`<!-- ASSET: ${rel} |`)).length === 0);
  check('CSS has ASSET comments for fonts and cover', ['assets/fonts/ui.woff2','assets/fonts/mono.woff2','assets/images/cover-fallback.png'].every(rel => css.includes(`/* ASSET: ${rel} |`)));
  check('assets README lists every asset', declared.every(rel => readme.includes(rel.split('/').pop())));
  check('service worker tolerates missing art', /Promise\.allSettled/.test(fs.readFileSync(`${ROOT}sw.js`, 'utf8')));
  const loaded = await ev(`(async () => {
    const urls = ${JSON.stringify(declared.map(rel => `./${rel}`))};
    const statuses = await Promise.all(urls.map(u => fetch(u).then(r => r.status).catch(() => 0)));
    const logo = document.querySelector('.brand-mark');
    return {statuses, logoWidth: logo.naturalWidth, complete: logo.complete};
  })()`);
  check('all referenced art loads in the browser', loaded.statuses.every(s => s === 200) && loaded.complete && loaded.logoWidth > 48, JSON.stringify(loaded));

  // Controls and actions.
  const buttons = await ev(`(() => ['shuffle','prev','play','next','repeat','themeBtn','saverBtn','favAction','addListAction','shareAction','moreAction'].map(id => {
    const b = document.getElementById(id);
    const r = b.getBoundingClientRect();
    return {id, w: Math.round(r.width), h: Math.round(r.height), label: b.getAttribute('aria-label') || b.title, svg: !!b.querySelector('svg'), hidden: b.hidden};
  }))()`);
  check('transport controls are round SVG buttons with labels', buttons.filter(b => ['shuffle','prev','play','next','repeat'].includes(b.id)).every(b => b.svg && b.label && b.h >= 48), JSON.stringify(buttons));
  check('play is the large brown control', Math.round(buttons.find(b => b.id === 'play').w) === 64);
  check('theme and screen-saver controls are labelled', buttons.find(b => b.id === 'themeBtn').label && buttons.find(b => b.id === 'saverBtn').label);
  check('share is hidden before a YouTube song is selected', buttons.find(b => b.id === 'shareAction').hidden);

  await clickRow(SINHALA);
  await sleep(350);
  check('share stays hidden for my own files', await ev(`document.getElementById('shareAction').hidden`));
  const beforeFav = await ev(`document.getElementById('favAction').getAttribute('aria-pressed')`);
  await clickSelector('#favAction');
  await sleep(200);
  check('favourite action toggles the current song', await ev(`document.getElementById('favAction').getAttribute('aria-pressed')`) !== beforeFav);
  await clickSelector('#addListAction');
  check('playlist action opens a real menu', await ev(`!document.getElementById('addListMenu').hidden && document.getElementById('addListMenu').children.length >= 1`));
  await clickSelector('#moreAction');
  check('more action opens a real menu', await ev(`!document.getElementById('moreMenu').hidden`));
  await ev(`document.getElementById('moreAction').click()`);
  const arm = await ev(`(() => {
    const tone = document.getElementById('tonearm');
    const hit = document.getElementById('tonearmHit');
    const cs = getComputedStyle(tone);
    return {d: hit.getAttribute('d'), origin: cs.transformOrigin, angle: cs.getPropertyValue('--arm-angle').trim()};
  })()`);
  check('tonearm rotates only around its top pivot', /^M180 54 L286 104$/.test(arm.d) && /180px 54px/.test(arm.origin), JSON.stringify(arm));
  check('volume percentage tracks the slider', await ev(`document.getElementById('volumePct').textContent`) === '80%');
  check('playlist picker has Downloads and Recent', await ev(`[...document.getElementById('view').options].some(o => o.value === 'downloads') && [...document.getElementById('view').options].some(o => o.value === 'recent')`));
  check('file note is hidden when served over http', await ev(`document.getElementById('fileNote').hidden`));

  await clickSelector('#appMenuBtn', true);
  await clickSelector('[data-nav="downloads"]', true);
  await sleep(250);
  const downloads = await ev(`[...document.querySelectorAll('.track-title')].map(n => n.textContent)`);
  check('Downloads lists only my own files', downloads.length === 1 && downloads[0] === SINHALA, JSON.stringify(downloads));
  await clickSelector('[data-nav="home"]', true);

  // YouTube stays visible and uncovered.
  await clickRow('YouTube sample');
  await waitFor(`!document.getElementById('ytDock').hidden`, 'YouTube dock visible');
  const yt = await ev(`(() => {
    const r = document.getElementById('yt').getBoundingClientRect();
    return {w: Math.round(r.width), h: Math.round(r.height), share: !document.getElementById('shareAction').hidden,
      canvasZ: Number(getComputedStyle(document.getElementById('ink')).zIndex), dockZ: Number(getComputedStyle(document.getElementById('ytDock')).zIndex)};
  })()`);
  check('YouTube player is at least 200x200 and uncovered', yt.w >= 200 && yt.h >= 200 && yt.canvasZ < yt.dockZ, JSON.stringify(yt));
  check('share is shown for YouTube links', yt.share);
  const titleBars = await ev(`document.getElementById('eqBars').classList.contains('decorative')`);
  check('decorative bars loop for YouTube', titleBars);

  // Responsive screenshots in both themes.
  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    const darkTokens = await tokens();
    if (theme === 'dark') {
      check('dark tokens are the matching luxury set', darkTokens['--bg'] === '#19130F' && darkTokens['--surface'] === '#261C16' && darkTokens['--ink'] === '#F6E9DC' && darkTokens['--copper'] === '#C68B54', JSON.stringify(darkTokens));
      check('theme choice survives reload', await ev(`document.documentElement.dataset.theme`) === 'dark');
    }
    for (const [width, height, mobile] of [[1808, 870, false], [1366, 768, false], [360, 740, true]]) {
      await viewport(width, height, mobile);
      const layout = await ev(`(() => {
        const rect = s => { const r = document.querySelector(s).getBoundingClientRect(); return {top:Math.round(r.top), bottom:Math.round(r.bottom), left:Math.round(r.left), right:Math.round(r.right), w:Math.round(r.width)}; };
        const nav = document.querySelector('.main-nav');
        return {
          record: rect('#turntable'), player: rect('.player-panel'), library: rect('#library'),
          navFixed: getComputedStyle(nav).position,
          overflow: document.documentElement.scrollWidth <= innerWidth + 1,
          controls: ['#seek','#shuffle','#prev','#play','#next','#repeat','#volume'].every(s => {
            const r = document.querySelector(s).getBoundingClientRect();
            return r.top >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
          })
        };
      })()`);
      const name = `redesign-${width}x${height}-${theme}`;
      if (width === 1808) {
        check(`${theme} 1808: header/record/player/library fit`, layout.record.left < layout.player.left && layout.library.top < height && layout.controls, JSON.stringify(layout));
      } else if (width === 1366) {
        check(`${theme} 1366: library visible, no overflow`, layout.library.top < height && layout.overflow && layout.controls, JSON.stringify(layout));
      } else {
        check(`${theme} 360: stacked one column with bottom nav`, layout.player.top >= layout.record.top && layout.library.top >= layout.player.top && layout.navFixed === 'fixed' && layout.overflow, JSON.stringify(layout));
      }
      check(`${theme} ${width}: no sideways scroll`, layout.overflow);
      console.log(`SCREENSHOT  ${await shot(name)}`);
    }
  }

  await setTheme('light');
  const appErrors = errors.filter(e => !/youtube|iframe_api|noembed|www\.google|gstatic|failed to load resource/i.test(e));
  console.log('\nCONSOLE ERRORS (all):');
  console.log(errors.length ? errors.join('\n') : 'none');
  check('no app console errors', appErrors.length === 0, appErrors.join(' | '));
  console.log(`\n${failures.length ? `FAILED: ${failures.join(', ')}` : 'ALL REDESIGN CHECKS PASSED'}`);
  ws.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
