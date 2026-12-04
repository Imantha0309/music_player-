(() => {
  'use strict';

  const KEY = 'musicbox-v1';
  const DB_NAME = 'musicbox-files-v1';
  const ID_RE = /^[\w-]{11}$/;
  const FILE_ID_RE = /^file-[A-Za-z0-9-]+$/;
  const RING_R = 405;
  const RING_C = 2 * Math.PI * RING_R;
  const RING_CX = 450;
  const RING_CY = 540;
  const ARM_PIVOT = {x: 880, y: 150};
  const ARM_NEEDLE_LEN = 520;
  const ARM_REST_ANGLE = 0;
  const ARM_PLAY_MIN = 10;
  const ARM_PLAY_MAX = 30;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = id => document.getElementById(id);

  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function clean(raw) {
    const settings = raw && typeof raw.settings === 'object' ? raw.settings : {};
    const seen = new Set();
    const songs = (Array.isArray(raw?.songs) ? raw.songs : []).map(s => {
      if (!s || typeof s.id !== 'string') return null;
      const id = s.id;
      const isFile = s.type === 'file' || FILE_ID_RE.test(id);
      if (!isFile && !ID_RE.test(id)) return null;
      if (seen.has(id)) return null;
      seen.add(id);
      const title = String(s.title || s.name || (isFile ? 'My file' : 'YouTube song'));
      return {
        id,
        type: isFile ? 'file' : 'yt',
        fileId: isFile ? String(s.fileId || id) : undefined,
        name: isFile ? String(s.name || title) : undefined,
        title,
        author: String(s.author || ''),
        fav: !!s.fav,
        duration: Number(s.duration) || 0,
        last: Number(s.last) || 0
      };
    }).filter(Boolean);

    const ids = new Set(songs.map(s => s.id));
    const lists = (Array.isArray(raw?.lists) ? raw.lists : [])
      .filter(l => l && typeof l.id === 'string')
      .map(l => ({
        id: String(l.id),
        name: String(l.name || 'Playlist'),
        songs: (Array.isArray(l.songs) ? l.songs : []).filter(i => ids.has(i))
      }));

    return {
      songs,
      lists,
      settings: {
        volume: clamp(Number(settings.volume ?? 80), 0, 100),
        repeat: clamp(Math.round(Number(settings.repeat ?? 0)), 0, 2),
        shuffle: !!settings.shuffle,
        theme: settings.theme === 'dark' ? 'dark' : 'light',
        uiSound: !!settings.uiSound
      }
    };
  }

  function load() {
    try { return clean(JSON.parse(localStorage.getItem(KEY))); }
    catch { return clean(null); }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch { say('Could not save. Your browser is blocking storage.'); }
  }

  const say = text => { $('msg').textContent = text || ''; };

  function setPlayerState(state) {
    document.body.dataset.playerState = state;
  }

  function uiFeedback(kind = 'click') {
    if (!data.settings.uiSound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!uiCtx) uiCtx = new Ctx();
      uiCtx.resume?.().catch(() => {});
      const now = uiCtx.currentTime;
      const osc = uiCtx.createOscillator();
      const gain = uiCtx.createGain();
      const confirm = kind === 'confirm';
      osc.type = 'sine';
      osc.frequency.setValueAtTime(confirm ? 660 : 420, now);
      if (confirm) osc.frequency.exponentialRampToValueAtTime(880, now + .09);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(.06, now + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, now + (confirm ? .16 : .09));
      osc.connect(gain).connect(uiCtx.destination);
      osc.start(now);
      osc.stop(now + (confirm ? .18 : .11));
    } catch { /* sound is optional */ }
  }

  function setFormState(state, message) {
    const form = $('addForm');
    form.classList.remove('is-loading', 'is-success', 'is-error');
    if (state) form.classList.add(`is-${state}`);
    form.setAttribute('aria-busy', String(state === 'loading'));
    clearTimeout(formTimer);
    if (state === 'success' || state === 'error') {
      formTimer = setTimeout(() => { form.classList.remove(`is-${state}`); }, 2200);
    }
    if (message) say(message);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch { /* fall through */ }
    try {
      const field = el('textarea', {value: text});
      field.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.append(field);
      field.select();
      const ok = document.execCommand('copy');
      field.remove();
      return ok;
    } catch { return false; }
  }

  const song = id => data.songs.find(s => s.id === id);
  const fmt = t => {
    if (!Number.isFinite(t) || t < 0) t = 0;
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  };
  const formatBytes = bytes => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  };

  function setRangeFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const p = max > min ? (Number(input.value) - min) / (max - min) : 0;
    input.style.setProperty('--fill', `${clamp(p, 0, 1) * 100}%`);
  }

  function updateVolumeUI(value) {
    const v = clamp(Math.round(Number(value)), 0, 100);
    $('volume').value = String(v);
    $('volumePct').textContent = `${v}%`;
    $('volume').setAttribute('aria-valuetext', `${v} percent`);
    const muted = v === 0;
    $('muteBtn').setAttribute('aria-pressed', String(muted));
    $('muteBtn').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    $('muteBtn').title = muted ? 'Unmute' : 'Mute';
    setRangeFill($('volume'));
  }

  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = next === 'dark' ? '#19130F' : '#F7E8DC';
    const label = `Switch to ${next === 'dark' ? 'light' : 'dark'} theme`;
    $('themeBtn').setAttribute('aria-label', label);
    $('themeBtn').title = label;
    $('fileNote').hidden = location.protocol !== 'file:';
  }

  let data = load();
  let view = 'all';
  let queue = [];
  let current = null;
  let history = [];
  let repeat = data.settings.repeat;
  let currentEngine = 'none';
  let startToken = 0;
  let errors = 0;
  let seeking = false;
  let draggingArm = false;
  let yPlayer = null;
  let yReady = false;
  let ytPromise = null;
  let spinAnim = null;
  let spinRaf = 0;
  let spinTimer = 0;
  let wakeLock = null;
  let storagePersisted = false;
  let persistAsked = false;
  let saverOn = false;
  let hadFullscreen = false;
  let idleTimer = 0;
  let driftIndex = 0;
  let dbPromise = null;
  let audioCtx = null;
  let analyser = null;
  let barRaf = 0;
  let uiCtx = null;
  let formTimer = 0;
  let lastVolume = 80;

  const fileUrls = new Map();
  const fileRecords = new Map();
  const audio = $('audio');

  const el = (tag, props = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'onclick') node.onclick = value;
      else if (key === 'onchange') node.onchange = value;
      else if (key === 'href') node.setAttribute('href', value);
      else if (key.startsWith('aria-') || key.startsWith('data-')) node.setAttribute(key, value);
      else node[key] = value;
    }
    node.append(...kids);
    return node;
  };

  // ---------- IndexedDB for my files ----------
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', {keyPath: 'id'});
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Storage error'));
    });
    return dbPromise;
  }

  async function idbGet(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction('files', 'readonly').objectStore('files').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbAll() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction('files', 'readonly').objectStore('files').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadStoredFiles() {
    const records = await idbAll();
    for (const rec of records) {
      if (!rec || !rec.blob) continue;
      const size = rec.blob.size || rec.size || 0;
      fileRecords.set(rec.id, {id: rec.id, name: rec.name || 'My file', mime: rec.mime || '', size});
      fileUrls.set(rec.id, URL.createObjectURL(rec.blob));
    }
    updateStorage();
  }

  function updateStorage() {
    let bytes = 0;
    fileRecords.forEach(r => { bytes += r.size || 0; });
    const kept = storagePersisted ? 'browser is keeping these files' : 'browser may clear these files';
    $('storage').textContent = `My files ${formatBytes(bytes)} · ${kept}`;
    if (navigator.storage?.estimate) {
      navigator.storage.estimate().then(est => {
        $('storage').title = `My files ${formatBytes(bytes)} · browser usage ${formatBytes(est.usage || 0)} of ${formatBytes(est.quota || 0)} · ${kept}`;
      }).catch(() => {});
    }
  }

  function askPersist() {
    if (persistAsked || !navigator.storage?.persist) return;
    persistAsked = true;
    navigator.storage.persist().then(ok => {
      storagePersisted = !!ok;
      updateStorage();
    }).catch(() => {});
  }

  // ---------- Media Session / wake lock ----------
  function setMediaSession(s) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: s.title,
        artist: s.author || (s.type === 'file' ? 'My Music Box' : 'YouTube'),
        album: 'My Music Box',
        artwork: [{src: './assets/icons/icon-192.png', sizes: '192x192', type: 'image/png'}]
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
      navigator.mediaSession.setActionHandler('seekto', event => {
        if (Number.isFinite(event.seekTime)) seekTo(event.seekTime);
      });
    } catch { /* unsupported action */ }
  }

  function setSessionState(playing) {
    try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; }
    catch { /* unsupported */ }
  }

  function isPlaying() {
    if (currentEngine === 'file') return !audio.paused && !audio.ended;
    if (currentEngine === 'yt') {
      return !!(yPlayer && typeof yPlayer.getPlayerState === 'function' && yPlayer.getPlayerState() === 1);
    }
    return false;
  }

  async function requestWake() {
    if (!navigator.wakeLock?.request) return;
    if (wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
        if (isPlaying()) requestWake();
      });
    } catch { /* no wake lock support or permission */ }
  }

  async function releaseWake() {
    if (!wakeLock) return;
    const lock = wakeLock;
    wakeLock = null;
    try { await lock.release(); }
    catch { /* already released */ }
  }

  // ---------- library ----------
  function isAvailable(s) {
    if (!s) return false;
    return s.type === 'file' ? fileUrls.has(s.id) : !!navigator.onLine;
  }

  function noteFor(s) {
    if (!s) return 'Nothing playing';
    if (s.type === 'yt' && !navigator.onLine) return 'Needs internet';
    if (s.type === 'file' && !fileUrls.has(s.id)) return 'File missing';
    return '';
  }

  function visible() {
    let songs;
    if (view === 'all' || view === 'home' || view === 'library') songs = data.songs.slice();
    else if (view === 'fav') songs = data.songs.filter(s => s.fav);
    else if (view === 'downloads') songs = data.songs.filter(s => s.type === 'file');
    else if (view === 'recent') songs = data.songs.slice().sort((a, b) => (b.last || 0) - (a.last || 0));
    else songs = (data.lists.find(l => l.id === view)?.songs || []).map(song).filter(Boolean);
    const q = $('search').value.trim().toLowerCase();
    return q ? songs.filter(s => `${s.title} ${s.author} ${s.name || ''}`.toLowerCase().includes(q)) : songs;
  }

  function renderSelect() {
    const sel = $('view');
    const fixed = ['all', 'fav', 'downloads', 'recent'];
    sel.replaceChildren(
      new Option(`All songs (${data.songs.length})`, 'all'),
      new Option(`Favourites (${data.songs.filter(s => s.fav).length})`, 'fav'),
      new Option(`Downloads (${data.songs.filter(s => s.type === 'file').length})`, 'downloads'),
      new Option(`Recent (${data.songs.filter(s => s.last).length})`, 'recent'),
      ...data.lists.map(l => new Option(`${l.name} (${l.songs.length})`, l.id))
    );
    if (!fixed.includes(view) && !data.lists.some(l => l.id === view)) view = 'all';
    sel.value = view;
    $('delList').hidden = fixed.includes(view);
  }

  function renderDial() {
    const items = [
      {value: 'all', label: 'All'},
      {value: 'fav', label: 'Fav'},
      {value: 'downloads', label: 'Files'},
      {value: 'recent', label: 'Recent'},
      ...data.lists.map(l => ({value: l.id, label: l.name}))
    ];
    const radius = window.innerWidth < 520 ? 72 : 104;
    const menu = $('dialMenu');
    menu.replaceChildren(...items.map((item, i) => {
      const angle = -110 + (items.length === 1 ? 60 : i * 120 / (items.length - 1));
      const rad = angle * Math.PI / 180;
      const label = el('button', {
        class: 'dial-label', type: 'button', text: item.label, tabIndex: -1,
        'aria-hidden': 'true', title: item.label
      });
      label.style.setProperty('--dx', `${Math.cos(rad) * radius}px`);
      label.style.setProperty('--dy', `${Math.sin(rad) * radius}px`);
      label.onclick = () => {
        view = item.value;
        closeDial();
        render();
      };
      return label;
    }));
  }

  function detailFor(s) {
    const note = noteFor(s);
    if (note) return note;
    return s.author || (s.type === 'file' ? 'From your device' : 'YouTube');
  }

  function render() {
    renderSelect();
    renderDial();
    const songs = visible();
    const frag = document.createDocumentFragment();

    if (!songs.length) {
      frag.append(el('li', {class: 'empty', text: data.songs.length ? 'No songs match here.' : 'Add a file or paste a YouTube link to begin.'}));
    }

    songs.forEach((s, i) => {
      const available = isAvailable(s);
      const li = el('li', {class: `${s.id === current ? 'current ' : ''}${available ? '' : 'offline'}`});

      const play = () => {
        if (!isAvailable(s)) { say(noteFor(s)); return; }
        queue = visible().map(x => x.id);
        history = [];
        errors = 0;
        uiFeedback('click');
        start(s.id);
      };

      const main = el('button', {class: 'track-main', type: 'button', title: available ? 'Play this song' : noteFor(s)},
        el('span', {class: 'track-num', text: String(i + 1).padStart(2, '0')}),
        el('span', {class: 'track-cover', 'aria-hidden': 'true'}),
        el('span', {class: 'track-copy'},
          el('span', {class: 'track-title', text: s.title}),
          el('span', {class: 'track-detail', text: detailFor(s)})
        ),
        el('span', {class: 'track-duration mono', text: s.duration ? fmt(s.duration) : '—'})
      );
      main.onclick = play;

      const fav = el('button', {class: 'icon-btn', type: 'button', title: s.fav ? 'Remove favourite' : 'Add favourite', text: s.fav ? '♥' : '♡'});
      fav.onclick = () => { s.fav = !s.fav; save(); render(); uiFeedback('confirm'); };

      const rowPlay = el('button', {class: 'icon-btn row-play', type: 'button', title: 'Play', 'aria-label': `Play ${s.title}`},
        el('svg', {}, el('use', {href: '#i-play'}))
      );
      rowPlay.onclick = play;

      const add = el('select', {class: 'track-add', title: 'Add to playlist', 'aria-label': `Add ${s.title} to playlist`},
        new Option('+', ''),
        ...data.lists.map(l => new Option(l.name, l.id)),
        new Option('New list…', 'new')
      );
      add.onchange = () => {
        const list = add.value === 'new' ? createList() : data.lists.find(l => l.id === add.value);
        if (list) {
          if (!list.songs.includes(s.id)) { list.songs.push(s.id); say(`Added to ${list.name}`); uiFeedback('confirm'); }
          else say('Already in that list.');
        }
        save();
        render();
      };

      const inList = data.lists.some(l => l.id === view);
      const rename = el('button', {type: 'button', title: 'Rename', text: 'Rename'});
      rename.onclick = () => {
        const name = prompt('Song name', s.title)?.trim();
        if (name) { s.title = name; save(); render(); showNow(); uiFeedback('confirm'); }
      };

      const remove = el('button', {type: 'button', title: inList ? 'Remove from list' : 'Delete from library', text: inList ? 'Remove from list' : 'Delete from library'});
      remove.onclick = () => removeSong(s);

      const rowMenu = el('span', {class: 'row-menu', hidden: ''}, rename, remove);
      const rowMore = el('button', {class: 'icon-btn row-more', type: 'button', title: 'More actions for this song', 'aria-label': `More actions for ${s.title}`, 'aria-expanded': 'false'}, '⋯');
      rowMore.onclick = event => {
        event.stopPropagation();
        const wasHidden = rowMenu.hidden;
        closeRowMenus();
        closeActionMenus();
        rowMenu.hidden = !wasHidden;
        rowMore.setAttribute('aria-expanded', String(!rowMenu.hidden));
      };

      li.append(
        main,
        el('span', {class: 'track-actions'}, fav, rowPlay, add, rowMore, rowMenu)
      );
      frag.append(li);
    });

    $('list').replaceChildren(frag);
  }

  async function removeSong(s) {
    const list = data.lists.find(l => l.id === view);
    if (list) {
      list.songs = list.songs.filter(i => i !== s.id);
      save();
      render();
      return;
    }
    if (!confirm(`Delete "${s.title}" from your library?`)) return;

    data.songs = data.songs.filter(x => x.id !== s.id);
    data.lists.forEach(l => { l.songs = l.songs.filter(i => i !== s.id); });
    queue = queue.filter(i => i !== s.id);
    history = history.filter(i => i !== s.id);

    if (s.type === 'file') {
      const url = fileUrls.get(s.id);
      if (url) URL.revokeObjectURL(url);
      fileUrls.delete(s.id);
      fileRecords.delete(s.id);
      try { await idbDelete(s.fileId || s.id); }
      catch { say('The song was removed, but its file could not be deleted.'); }
      updateStorage();
    }

    if (current === s.id) {
      current = null;
      currentEngine = 'none';
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (yReady && yPlayer && s.type === 'yt') {
        try { yPlayer.stopVideo(); }
        catch { /* ignore */ }
      }
      showYtDock(false);
      showNow();
      setPlayingUI(false);
      resetProgress();
    }

    save();
    render();
  }

  function createList() {
    const name = prompt('Playlist name')?.trim();
    if (!name) return null;
    const list = {id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name, songs: []};
    data.lists.push(list);
    return list;
  }

  function closeDial() {
    $('dialMenu').hidden = true;
    $('dial').setAttribute('aria-expanded', 'false');
  }

  function setNav(name) {
    document.querySelectorAll('[data-nav]').forEach(button => {
      const active = button.dataset.nav === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  function closeActionMenus() {
    ['addListMenu', 'moreMenu'].forEach(id => { $(id).hidden = true; });
    $('addListAction').setAttribute('aria-expanded', 'false');
    $('moreAction').setAttribute('aria-expanded', 'false');
  }

  function closeAppMenu() {
    $('appMenu').hidden = true;
    $('appMenuBtn').setAttribute('aria-expanded', 'false');
  }

  function closeRowMenus() {
    document.querySelectorAll('.row-menu').forEach(menu => { menu.hidden = true; });
    document.querySelectorAll('.row-more').forEach(button => button.setAttribute('aria-expanded', 'false'));
  }

  // ---------- links / metadata ----------
  function parseId(text) {
    text = text.trim();
    try {
      const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      const host = u.hostname.replace(/^(www|m|music)\./, '');
      let id = null;
      if (host === 'youtu.be') id = u.pathname.split('/')[1];
      else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/) || [])[1];
      }
      return ID_RE.test(id || '') ? id : null;
    } catch { return null; }
  }

  async function fetchInfo(id) {
    if (!navigator.onLine) return;
    try {
      const link = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
      const info = await (await fetch(`https://noembed.com/embed?url=${link}`)).json();
      if (info.title) updateInfo(id, info.title, info.author_name);
    } catch { /* the player fills in the title when it plays */ }
  }

  function updateInfo(id, title, author) {
    const s = song(id);
    if (!s || s.type !== 'yt') return;
    const changed = s.title !== title || s.author !== (author || '');
    s.title = title;
    s.author = author || '';
    if (changed) { save(); render(); showNow(); }
  }

  // ---------- playback ----------
  function updateActions() {
    const s = song(current);
    const fav = $('favAction');
    fav.setAttribute('aria-pressed', String(!!s?.fav));
    fav.title = s?.fav ? 'Remove current song from favourites' : 'Add current song to favourites';
    $('shareAction').hidden = !s || s.type !== 'yt';
    $('eqBars').classList.toggle('decorative', !s || s.type === 'yt');
    if (!s || s.type === 'yt' || !isPlaying()) {
      [...$('eqBars').children].forEach(bar => { bar.style.height = ''; });
    }
    ['renameCurrent', 'deleteCurrent'].forEach(id => {
      $(id).disabled = !s;
      $(id).title = s ? $(id).textContent : 'Add a song first';
    });
  }

  function syncThumb() {
    const thumb = $('ytThumb');
    if (!thumb) return;
    const s = song(current);
    if (s && s.type === 'yt' && ID_RE.test(s.id)) {
      const url = `https://i.ytimg.com/vi/${s.id}/mqdefault.jpg`;
      if (thumb.getAttribute('href') !== url) {
        thumb.setAttribute('href', url);
        thumb.hidden = false;
      }
    } else {
      thumb.hidden = true;
      thumb.removeAttribute('href');
    }
  }

  function showNow() {
    const s = song(current);
    updateActions();
    syncThumb();
    document.body.classList.toggle('has-song', !!s);
    const fullTitle = s ? s.title : 'Your box is quiet';
    $('title').textContent = fullTitle;
    $('title').title = fullTitle;
    document.title = s ? `♪ ${s.title} — My Music Box` : 'My Music Box';
    if (!s) {
      $('kind').textContent = 'Nothing playing';
      $('author').textContent = 'Add a file or paste a YouTube link.';
      $('saverKind').textContent = '';
      setPlayerState('idle');
      return;
    }
    if (!isPlaying()) setPlayerState('paused');
    const note = noteFor(s);
    $('kind').textContent = s.type === 'file' ? 'MY FILE · OFFLINE READY' : 'YOUTUBE · ONLINE';
    $('author').textContent = note || s.author || (s.type === 'file' ? 'From your device' : 'YouTube');
    $('saverKind').textContent = $('kind').textContent;
    const iframe = $('yt')?.querySelector('iframe');
    if (iframe) iframe.title = s.type === 'yt' ? `YouTube player: ${s.title}` : 'YouTube player';
  }

  function resetProgress() {
    const s = song(current);
    $('now').textContent = '0:00';
    $('total').textContent = fmt(s?.duration || 0);
    $('seek').value = '0';
    $('seek').setAttribute('aria-valuetext', `0:00 of ${fmt(s?.duration || 0)}`);
    setRangeFill($('seek'));
    $('progressRing').style.strokeDashoffset = String(RING_C);
    $('redDot').setAttribute('cx', String(RING_CX));
    $('redDot').setAttribute('cy', String(RING_CY - RING_R));
    if (!isPlaying()) setArmAngle(ARM_REST_ANGLE);
  }

  function showYtDock(show) {
    $('ytDock').hidden = !show;
  }

  function stopYouTube() {
    if (yReady && yPlayer) {
      try { yPlayer.stopVideo(); }
      catch { /* ignore */ }
    }
    showYtDock(false);
  }

  async function start(id, autoplay = true) {
    const token = ++startToken;
    const s = song(id);
    if (!s) return;
    if (!isAvailable(s)) { say(noteFor(s)); return; }

    current = id;
    s.last = Date.now();
    save();
    showNow();
    render();
    resetProgress();
    setMediaSession(s);
    setPlayerState('paused');
    say('');

    try {
      if (s.type === 'file') {
        stopYouTube();
        currentEngine = 'file';
        audio.src = fileUrls.get(s.id);
        audio.load();
        setupAnalyser();
        audioCtx?.resume?.().catch(() => {});
        if (!barRaf) drawBars();
        if (autoplay) await audio.play();
      } else {
        audio.pause();
        currentEngine = 'yt';
        showYtDock(true);
        const player = await ensureYouTube();
        if (token !== startToken || current !== id) return;
        player.setVolume(+$('volume').value);
        if (autoplay) player.loadVideoById(id);
        else player.cueVideoById(id);
      }
    } catch (err) {
      if (err?.name === 'NotAllowedError') say('Tap play to start.');
      else say(err?.message === 'Needs internet' ? 'Needs internet' : 'Could not play this song.');
    }
  }

  function togglePlay() {
    if (!current) { uiFeedback('click'); step(1); return; }
    const s = song(current);
    if (!isAvailable(s)) { say(noteFor(s)); return; }
    uiFeedback('click');

    if (currentEngine === 'file') {
      if (audio.paused) audio.play().catch(() => say('Tap play to start.'));
      else audio.pause();
    } else if (currentEngine === 'yt' && yReady && yPlayer) {
      if (yPlayer.getPlayerState() === 1) yPlayer.pauseVideo();
      else yPlayer.playVideo();
    } else {
      start(current);
    }
  }

  function step(dir, auto = false) {
    if (!queue.length) queue = visible().map(s => s.id);
    if (!queue.length) return;
    const shuffle = $('shuffle').classList.contains('on');

    if (dir < 0 && history.length) { start(history.pop()); return; }

    let i = queue.indexOf(current);
    if (shuffle && dir > 0 && queue.length > 1) {
      const others = queue.filter(x => x !== current);
      if (current) history.push(current);
      const pick = others[Math.floor(Math.random() * others.length)];
      if (auto && !isAvailable(song(pick))) { say(noteFor(song(pick))); return; }
      start(pick);
      return;
    }

    i = i < 0 ? 0 : i + dir;
    if (auto && i >= queue.length && repeat === 0) { setPlayingUI(false); return; }
    const id = queue[(i + queue.length) % queue.length];
    if (!isAvailable(song(id))) { say(noteFor(song(id))); return; }
    start(id);
  }

  function duration() {
    if (currentEngine === 'file') return Number(audio.duration) || song(current)?.duration || 0;
    if (currentEngine === 'yt' && yReady && yPlayer) return yPlayer.getDuration?.() || 0;
    return song(current)?.duration || 0;
  }

  function position() {
    if (currentEngine === 'file') return audio.currentTime || 0;
    if (currentEngine === 'yt' && yReady && yPlayer) return yPlayer.getCurrentTime?.() || 0;
    return 0;
  }

  function seekTo(seconds) {
    const d = duration();
    if (!d) return;
    const t = clamp(seconds, 0, d);
    if (currentEngine === 'file') audio.currentTime = t;
    else if (currentEngine === 'yt' && yReady && yPlayer) yPlayer.seekTo(t, true);
    $('seek').value = String(Math.round(clamp(t / d, 0, 1) * 1000));
    paintProgress(t, d);
    try { navigator.mediaSession.setPositionState?.({duration: d, playbackRate: 1, position: t}); }
    catch { /* unsupported */ }
  }

  function setArmAngle(deg) {
    $('tonearm').style.setProperty('--arm-angle', `${deg.toFixed(2)}deg`);
  }

  function armAngleForProgress(p) {
    return ARM_PLAY_MIN + clamp(p, 0, 1) * (ARM_PLAY_MAX - ARM_PLAY_MIN);
  }

  function setArmRest(rest) {
    $('tonearmLift').style.transform = 'none';
    if (rest) setArmAngle(ARM_REST_ANGLE);
  }

  function rampSpin(target, ms) {
    if (!spinAnim || reduce) return;
    cancelAnimationFrame(spinRaf);
    const from = spinAnim.playbackRate;
    const began = performance.now();
    const tick = now => {
      const k = clamp((now - began) / ms, 0, 1);
      spinAnim.playbackRate = from + (target - from) * k;
      if (k < 1) spinRaf = requestAnimationFrame(tick);
    };
    spinRaf = requestAnimationFrame(tick);
  }

  function stopSpinNow() {
    clearTimeout(spinTimer);
    spinTimer = 0;
    if (!spinAnim) return;
    cancelAnimationFrame(spinRaf);
    spinAnim.pause();
    spinAnim.playbackRate = 0;
  }

  function updatePlayButtons(playing) {
    const label = playing ? 'Pause' : 'Play';
    ['play', 'saverPlay'].forEach(id => {
      const button = $(id);
      button.classList.toggle('is-playing', playing);
      button.setAttribute('aria-label', label);
      button.title = label;
    });
  }

  function setPlayingUI(playing) {
    updatePlayButtons(playing);
    setSessionState(playing);
    setPlayerState(playing ? 'playing' : current ? 'paused' : 'idle');
    const arm = $('tonearm');
    if (playing) {
      setArmRest(false);
      const p = duration() ? clamp(position() / duration(), 0, 1) : 0;
      arm.style.transition = '';
      setArmAngle(armAngleForProgress(p));
      arm.dataset.tracking = '0';
      if (!reduce && spinAnim) {
        clearTimeout(spinTimer);
        // Arm moves in 800ms, then label spins.
        spinTimer = setTimeout(() => {
          if (!isPlaying()) return;
          arm.dataset.tracking = '1';
          arm.style.transition = 'none';
          if (spinAnim) {
            spinAnim.play();
            spinAnim.playbackRate = 1;
          }
        }, 800);
      } else {
        clearTimeout(spinTimer);
        spinTimer = 0;
        arm.dataset.tracking = '1';
        arm.style.transition = 'none';
        if (spinAnim) spinAnim.pause();
      }
      requestWake();
      wakeSaver();
    } else {
      clearTimeout(spinTimer);
      spinTimer = 0;
      arm.dataset.tracking = '0';
      arm.style.transition = '';
      stopSpinNow();
      setArmRest(true);
      releaseWake();
    }
    updateActions();
  }

  function setupAnalyser() {
    if (audioCtx || !(window.AudioContext || window.webkitAudioContext)) return;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      audioCtx.resume?.().catch(() => {});
    } catch { analyser = null; }
  }

  function drawBars() {
    const bars = [...$('eqBars').children];
    if (!analyser || currentEngine !== 'file' || !isPlaying() || reduce) {
      bars.forEach(bar => { bar.style.height = ''; });
      barRaf = 0;
      return;
    }
    audioCtx.resume?.().catch(() => {});
    const bins = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(bins);
    bars.forEach((bar, i) => {
      const from = Math.floor(i * bins.length / bars.length);
      const to = Math.floor((i + 1) * bins.length / bars.length);
      let sum = 0;
      for (let n = from; n < to; n++) sum += bins[n] || 0;
      const level = to > from ? sum / (to - from) / 255 : 0;
      bar.style.height = `${Math.round(10 + clamp(level, 0, 1) * 30)}px`;
    });
    barRaf = requestAnimationFrame(drawBars);
  }

  function paintProgress(t, d) {
    const p = d ? clamp(t / d, 0, 1) : 0;
    $('now').textContent = fmt(t);
    $('total').textContent = fmt(d);
    if (!seeking) $('seek').value = String(Math.round(p * 1000));
    setRangeFill($('seek'));
    $('seek').setAttribute('aria-valuetext', `${fmt(t)} of ${fmt(d)}`);
    $('progressRing').style.strokeDashoffset = String(RING_C * (1 - p));
    const angle = 2 * Math.PI * p;
    $('redDot').setAttribute('cx', String(RING_CX + RING_R * Math.sin(angle)));
    $('redDot').setAttribute('cy', String(RING_CY - RING_R * Math.cos(angle)));
    if (draggingArm || isPlaying()) {
      const arm = $('tonearm');
      if (isPlaying() && !draggingArm && arm.dataset.tracking === '1') arm.style.transition = 'none';
      setArmAngle(armAngleForProgress(p));
    }
    return p;
  }

  // ---------- YouTube IFrame player ----------
  function ensureYouTube() {
    if (yReady && yPlayer) return Promise.resolve(yPlayer);
    if (!navigator.onLine) return Promise.reject(new Error('Needs internet'));
    if (ytPromise) return ytPromise;

    ytPromise = new Promise((resolve, reject) => {
      const create = () => {
        if (!window.YT || !window.YT.Player) {
          reject(new Error('YouTube player could not load'));
          return;
        }
        yPlayer = new YT.Player('yt', {
          width: 320,
          height: 240,
          playerVars: {playsinline: 1, rel: 0},
          events: {
            onReady: () => {
              yReady = true;
              yPlayer.setVolume(+$('volume').value);
              const iframe = $('yt').querySelector('iframe');
              if (iframe) iframe.title = `YouTube player${song(current)?.title ? ': ' + song(current).title : ''}`;
              resolve(yPlayer);
              if (current && song(current)?.type === 'yt') yPlayer.cueVideoById(current);
            },
            onStateChange: event => {
              if (currentEngine !== 'yt') return;
              if (event.data === 1) {
                errors = 0;
                setPlayingUI(true);
                const video = yPlayer.getVideoData?.();
                if (video?.title && video.video_id === current && song(current)?.title === 'YouTube song') {
                  updateInfo(current, video.title, video.author);
                }
              } else if (event.data === 2) {
                setPlayingUI(false);
              } else if (event.data === 0) {
                setPlayingUI(false);
                if (repeat === 2 && yPlayer) { yPlayer.seekTo(0, true); yPlayer.playVideo(); }
                else step(1, true);
              } else {
                setPlayingUI(false);
              }
            },
            onError: event => {
              if (currentEngine !== 'yt') return;
              if (event.data === 153) {
                say('Open this page from a website or localhost to use YouTube.');
                return;
              }
              errors++;
              say('This video cannot be played here (removed, private, or embedding is off).');
              const failed = current;
              if (errors < Math.max(queue.length, 1)) {
                setTimeout(() => {
                  if (current === failed && errors < Math.max(queue.length, 1)) step(1, true);
                }, 1400);
              }
            }
          }
        });
      };

      if (window.YT && window.YT.Player) { create(); return; }
      window.onYouTubeIframeAPIReady = create;
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytPromise = null;
        window.onYouTubeIframeAPIReady = null;
        reject(new Error('Needs internet'));
      };
      document.head.append(script);
    });

    return ytPromise.catch(err => { ytPromise = null; throw err; });
  }

  // ---------- SVG tonearm dragging ----------
  function svgPoint(event) {
    const svg = $('deck');
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }

  function seekFromArm(event) {
    if (!current || !isAvailable(song(current))) return;
    const pt = svgPoint(event);
    const theta = Math.atan2(ARM_PIVOT.x - pt.x, pt.y - ARM_PIVOT.y) * 180 / Math.PI;
    const p = clamp((theta - ARM_PLAY_MIN) / (ARM_PLAY_MAX - ARM_PLAY_MIN), 0, 1);
    setArmAngle(armAngleForProgress(p));
    seekTo(p * duration());
  }

  function setupTonearm() {
    const hit = $('tonearmHit');
    hit.addEventListener('pointerdown', event => {
      if (!current || !isAvailable(song(current))) { say(current ? noteFor(song(current)) : 'Nothing playing'); return; }
      draggingArm = true;
      seeking = true;
      try { hit.setPointerCapture(event.pointerId); }
      catch { /* synthetic pointers cannot be captured */ }
      $('tonearm').classList.add('dragging');
      event.preventDefault();
      seekFromArm(event);
    });
    hit.addEventListener('pointermove', event => { if (draggingArm) seekFromArm(event); });
    const end = event => {
      if (!draggingArm) return;
      draggingArm = false;
      seeking = false;
      $('tonearm').classList.remove('dragging');
      if (!isPlaying()) setArmRest(true);
      try { if (hit.hasPointerCapture?.(event.pointerId)) hit.releasePointerCapture(event.pointerId); }
      catch { /* already released */ }
    };
    hit.addEventListener('pointerup', end);
    hit.addEventListener('pointercancel', end);
  }

  // ---------- ink wave canvas ----------
  let waves = [];
  let inkRaf = 0;

  function resizeInk() {
    const dpr = window.devicePixelRatio || 1;
    const canvas = $('ink');
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    canvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnWave(x, y) {
    if (reduce) return;
    waves.push({x, y, born: performance.now(), seed: Math.random() * 100});
    if (!inkRaf) inkRaf = requestAnimationFrame(drawWaves);
  }

  function drawWaves(now) {
    const ctx = $('ink').getContext('2d');
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    waves = waves.filter(w => now - w.born < 900);

    for (const w of waves) {
      const age = clamp((now - w.born) / 900, 0, 1);
      const ease = 1 - Math.pow(1 - age, 2.6);
      const reach = 74 + 16 * Math.sin(w.seed);
      ctx.save();
      ctx.filter = `blur(${(1.2 + age * 2.2).toFixed(2)}px)`;
      for (let ring = 0; ring < 3; ring++) {
        const r = reach * ease * (1 - ring * 0.19);
        if (r <= 1) continue;
        ctx.beginPath();
        for (let i = 0; i <= 40; i++) {
          const a = i / 40 * Math.PI * 2;
          const wobble = 1 + 0.09 * Math.sin(a * 3 + w.seed + ring) + 0.05 * Math.sin(a * 5 - w.seed);
          const px = w.x + Math.cos(a) * r * wobble;
          const py = w.y + Math.sin(a) * r * 0.72 * wobble;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(115,65,34,${((1 - age) * (0.3 - ring * 0.07)).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.45, (1 - age) * (2.2 - ring * 0.5));
        ctx.stroke();
      }
      ctx.restore();
    }

    if (waves.length) inkRaf = requestAnimationFrame(drawWaves);
    else { inkRaf = 0; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }

  function pressWave(target, x, y) {
    spawnWave(x, y);
    if (!reduce) {
      target.classList.add('squash');
      setTimeout(() => target.classList.remove('squash'), 170);
    }
  }

  function setupInk() {
    resizeInk();
    window.addEventListener('resize', () => { resizeInk(); renderDial(); });
    document.addEventListener('pointerdown', event => {
      const button = event.target.closest('button');
      if (button) pressWave(button, event.clientX, event.clientY);
    }, true);
    document.addEventListener('keydown', event => {
      if (!['Enter', ' '].includes(event.key) || event.repeat) return;
      const button = event.target.closest('button');
      if (!button) return;
      const r = button.getBoundingClientRect();
      pressWave(button, r.left + r.width / 2, r.top + r.height / 2);
    }, true);
  }

  // ---------- decorative background waves ----------
  function setupWaves() {
    const svg = $('waveSvg');
    const ns = 'http://www.w3.org/2000/svg';
    const paths = [
      {cls: 'wave-top', fill: 'var(--accent-peach)', opacity: '.5', d: 'M0 0H760C620 52 520 150 340 122 180 96 90 190 0 156Z'},
      {cls: 'wave-top wave-top--2', fill: 'var(--wave-peach)', opacity: '.55', d: 'M0 0H600C500 80 380 118 230 96 120 80 60 140 0 120Z'},
      {cls: 'wave-bottom', fill: 'var(--wave-peach)', opacity: '.5', d: 'M0 870V690C180 610 340 790 540 720 760 640 930 800 1130 740 1360 670 1560 820 1808 730V870Z'},
      {cls: 'wave-bottom wave-bottom--2', fill: 'var(--accent-orange)', opacity: '.18', d: 'M0 870V770C220 700 420 840 640 780 880 710 1080 850 1320 790 1520 740 1680 820 1808 780V870Z'}
    ];
    svg.replaceChildren(...paths.map(p => {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('class', `wave-path ${p.cls}`);
      path.setAttribute('fill', p.fill);
      path.setAttribute('opacity', p.opacity);
      path.setAttribute('d', p.d);
      return path;
    }));
    document.body.classList.toggle('waves-paused', document.visibilityState !== 'visible');
  }

  function setupAssets() {
    document.querySelectorAll('[data-asset]').forEach(node => {
      node.addEventListener('error', () => node.classList.add('asset-missing'));
      node.addEventListener('load', () => node.classList.remove('asset-missing'));
    });
    const thumb = $('ytThumb');
    if (thumb) thumb.addEventListener('error', () => { thumb.hidden = true; });
  }

  // ---------- screen saver ----------
  function wakeSaver() {
    if (!saverOn) return;
    $('saverControls').classList.remove('fade');
    document.body.classList.remove('saver-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      $('saverControls').classList.add('fade');
      document.body.classList.add('saver-idle');
    }, 3000);
  }

  function setSaver(on) {
    saverOn = on;
    if (!on) hadFullscreen = false;
    document.body.classList.toggle('screensaver', on);
    document.documentElement.style.overflow = on ? 'hidden' : '';
    document.body.style.overflow = on ? 'hidden' : '';
    $('saverBtn').setAttribute('aria-pressed', String(on));
    $('saverUI').hidden = !on;
    if (on) wakeSaver();
    else {
      clearTimeout(idleTimer);
      $('saverControls').classList.remove('fade');
      document.body.classList.remove('saver-idle');
    }
  }

  function toggleSaver() {
    const on = !saverOn;
    setSaver(on);
    if (on) {
      if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function exitSaver() {
    setSaver(false);
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  }

  function updateClock() {
    $('clock').textContent = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  }

  function setupSaver() {
    ['pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach(type => {
      document.addEventListener(type, wakeSaver, {passive: true});
    });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) { hadFullscreen = true; return; }
      if (hadFullscreen && saverOn) setSaver(false);
    });
    updateClock();
    setInterval(updateClock, 1000);
    const shifts = [[0, 0], [2, -1], [-2, 1], [3, 2], [-1, -3]];
    setInterval(() => {
      driftIndex = (driftIndex + 1) % shifts.length;
      document.documentElement.style.setProperty('--drift-x', `${shifts[driftIndex][0]}px`);
      document.documentElement.style.setProperty('--drift-y', `${shifts[driftIndex][1]}px`);
    }, 60000);
  }

  // ---------- backup / restore ----------
  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function dataURLToBlob(dataUrl) {
    const [head, body] = String(dataUrl).split(',');
    const mime = head.match(/:(.*?);/)?.[1] || 'application/octet-stream';
    const binary = atob(body || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], {type: mime});
  }

  async function exportBackup() {
    const payload = {version: 2, songs: data.songs, lists: data.lists, settings: data.settings, files: []};
    for (const s of data.songs.filter(x => x.type === 'file')) {
      const rec = await idbGet(s.fileId || s.id);
      if (rec) payload.files.push({id: rec.id, name: rec.name, mime: rec.mime, data: await blobToDataURL(rec.blob)});
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], {type: 'application/json'}));
    const link = el('a', {href: url, download: 'my-music-box-backup.json'});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say('Backup downloaded. It includes your own files.');
  }

  async function importBackup(file) {
    try {
      const raw = JSON.parse(await file.text());
      const incoming = clean(raw);
      incoming.songs.forEach(s => { if (!song(s.id)) data.songs.push(s); });
      incoming.lists.forEach(l => {
        const mine = data.lists.find(x => x.id === l.id);
        if (mine) mine.songs = [...new Set([...mine.songs, ...l.songs])];
        else data.lists.push(l);
      });

      for (const f of Array.isArray(raw.files) ? raw.files : []) {
        if (!f.id || !f.data) continue;
        const blob = dataURLToBlob(f.data);
        await idbPut({
          id: f.id,
          name: f.name || 'My file',
          mime: f.mime || blob.type || 'application/octet-stream',
          blob,
          created: Date.now()
        });
        if (!fileUrls.has(f.id)) fileUrls.set(f.id, URL.createObjectURL(blob));
        fileRecords.set(f.id, {id: f.id, name: f.name || 'My file', mime: f.mime || blob.type || '', size: blob.size});
      }

      data.settings = {...data.settings, ...incoming.settings};
      applySettings();
      save();
      render();
      showNow();
      updateStorage();
      say(`Restored ${incoming.songs.length} songs.`);
    } catch {
      say('That file is not a valid backup.');
    }
  }

  // ---------- files ----------
  function stripExt(name) {
    return String(name).replace(/\.(mp3|m4a)$/i, '');
  }

  async function handleFiles(files) {
    let added = 0;
    let firstId = null;
    for (const file of Array.from(files)) {
      const ok = /\.(mp3|m4a)$/i.test(file.name) || ['audio/mpeg', 'audio/mp4', 'audio/x-m4a'].includes(file.type);
      if (!ok) { say(`Skipped ${file.name} — only MP3 and M4A files are supported.`); continue; }
      const id = `file-${(crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)}`;
      try {
        await idbPut({id, name: file.name, mime: file.type || 'audio/mpeg', blob: file, created: Date.now()});
      } catch {
        say('Could not store that file. Your browser may be out of space.');
        continue;
      }
      fileUrls.set(id, URL.createObjectURL(file));
      fileRecords.set(id, {id, name: file.name, mime: file.type || '', size: file.size});
      data.songs.unshift({
        id, type: 'file', fileId: id, name: file.name,
        title: stripExt(file.name), author: file.type || 'My file', fav: false, duration: 0
      });
      if (!firstId) firstId = id;
      added++;
    }
    if (!added) return;
    askPersist();
    save();
    updateStorage();
    queue = visible().map(s => s.id);
    history = [];
    errors = 0;
    render();
    showNow();
    start(firstId);
    say(`Added ${added} ${added === 1 ? 'file' : 'files'} to your library.`);
    uiFeedback('confirm');
  }

  // ---------- settings / events ----------
  function applySettings() {
    lastVolume = data.settings.volume || 80;
    updateVolumeUI(data.settings.volume);
    audio.volume = data.settings.volume / 100;
    applyTheme(data.settings.theme);
    repeat = data.settings.repeat;
    const repeatLabels = ['Repeat off', 'Repeat all', 'Repeat one'];
    $('repeat').title = repeatLabels[repeat];
    $('repeat').setAttribute('aria-label', repeatLabels[repeat]);
    $('repeat').setAttribute('aria-pressed', String(repeat > 0));
    $('repeat').classList.toggle('on', repeat > 0);
    $('shuffle').classList.toggle('on', data.settings.shuffle);
    $('shuffle').setAttribute('aria-pressed', String(data.settings.shuffle));
    const sound = $('soundToggle');
    sound.setAttribute('aria-pressed', String(data.settings.uiSound));
    sound.textContent = `UI sounds · ${data.settings.uiSound ? 'On' : 'Off'}`;
    sound.title = data.settings.uiSound ? 'Turn off UI sounds' : 'Turn on UI sounds';
  }

  function bind() {
    $('addForm').addEventListener('submit', event => {
      event.preventDefault();
      const submit = $('addForm').querySelector('.add-submit');
      const id = parseId($('url').value);
      if (!id) { setFormState('error', 'That does not look like a YouTube video link.'); return; }

      setFormState('loading', 'Adding your link…');
      submit.disabled = true;
      if (!song(id)) data.songs.unshift({id, type: 'yt', title: 'YouTube song', author: '', fav: false, duration: 0});
      const list = data.lists.find(l => l.id === view);
      if (list && !list.songs.includes(id)) list.songs.unshift(id);
      if (view === 'fav') view = 'all';
      $('url').value = '';
      $('search').value = '';
      save();
      queue = visible().map(s => s.id);
      history = [];
      errors = 0;
      start(id);
      uiFeedback('confirm');

      if (!navigator.onLine) {
        submit.disabled = false;
        setFormState('error', 'Needs internet');
        return;
      }
      fetchInfo(id).finally(() => {
        submit.disabled = false;
        setFormState('success', 'Added to your library.');
      });
    });

    $('addFileBtn').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', event => {
      handleFiles(event.target.files);
      event.target.value = '';
    });

    $('view').addEventListener('change', event => {
      view = event.target.value;
      closeDial();
      render();
      setNav(view === 'downloads' ? 'downloads' : data.lists.some(l => l.id === view) ? 'playlists' : 'library');
    });
    $('search').addEventListener('input', render);
    $('newList').addEventListener('click', () => {
      const list = createList();
      if (list) { view = list.id; save(); render(); }
    });
    $('delList').addEventListener('click', () => {
      if (!confirm('Delete this playlist? The songs stay in your library.')) return;
      data.lists = data.lists.filter(l => l.id !== view);
      view = 'all';
      save();
      render();
    });

    $('dial').addEventListener('click', () => {
      const menu = $('dialMenu');
      menu.hidden = !menu.hidden;
      $('dial').setAttribute('aria-expanded', String(!menu.hidden));
    });

    $('appMenuBtn').addEventListener('click', () => {
      const menu = $('appMenu');
      const wasHidden = menu.hidden;
      closeActionMenus();
      closeRowMenus();
      menu.hidden = !wasHidden;
      $('appMenuBtn').setAttribute('aria-expanded', String(!menu.hidden));
    });

    $('soundToggle').addEventListener('click', () => {
      data.settings.uiSound = !data.settings.uiSound;
      applySettings();
      save();
      uiFeedback('confirm');
    });

    $('menuBackup').addEventListener('click', () => { closeAppMenu(); exportBackup(); });
    $('menuRestore').addEventListener('click', () => { closeAppMenu(); $('importFile').click(); });
    document.addEventListener('pointerdown', event => {
      if (!event.target.closest('.dial-wrap')) closeDial();
      if (!event.target.closest('.action-row')) closeActionMenus();
      if (!event.target.closest('.top-actions')) closeAppMenu();
      if (!event.target.closest('.track-actions') && !event.target.closest('.row-menu')) closeRowMenus();
    }, true);

    document.querySelectorAll('[data-nav]').forEach(button => {
      button.addEventListener('click', () => {
        const nav = button.dataset.nav;
        if (nav === 'home') { view = 'all'; window.scrollTo({top: 0, behavior: reduce ? 'auto' : 'smooth'}); }
        else if (nav === 'library') { view = 'all'; $('library').scrollIntoView({behavior: reduce ? 'auto' : 'smooth', block: 'start'}); }
        else if (nav === 'playlists') {
          view = data.lists[0]?.id || 'all';
          if (!data.lists.length) say('No playlists yet — use + List to create one.');
          $('library').scrollIntoView({behavior: reduce ? 'auto' : 'smooth', block: 'start'});
        }
        else { view = 'downloads'; $('library').scrollIntoView({behavior: reduce ? 'auto' : 'smooth', block: 'start'}); }
        render();
        setNav(nav);
      });
    });

    $('recentBtn').addEventListener('click', () => {
      view = view === 'recent' ? 'all' : 'recent';
      render();
      setNav('library');
    });

    $('themeBtn').addEventListener('click', () => {
      data.settings.theme = data.settings.theme === 'dark' ? 'light' : 'dark';
      applyTheme(data.settings.theme);
      save();
      uiFeedback('click');
    });

    $('favAction').addEventListener('click', () => {
      const s = song(current);
      if (!s) { say('Add a song first.'); return; }
      s.fav = !s.fav;
      save();
      render();
      showNow();
      say(s.fav ? 'Added to favourites.' : 'Removed from favourites.');
      uiFeedback('confirm');
    });

    $('addListAction').addEventListener('click', () => {
      const menu = $('addListMenu');
      const wasHidden = menu.hidden;
      closeActionMenus();
      if (!wasHidden) return;
      menu.replaceChildren(
        ...data.lists.map(l => el('button', {type: 'button', text: l.name, onclick: () => {
          const s = song(current);
          if (!s) { say('Add a song first.'); closeActionMenus(); return; }
          if (!l.songs.includes(s.id)) l.songs.push(s.id);
          save();
          render();
          closeActionMenus();
          say(`Added to ${l.name}`);
        }})),
        el('button', {type: 'button', text: 'New list…', onclick: () => {
          const s = song(current);
          const list = createList();
          if (list && s && !list.songs.includes(s.id)) list.songs.push(s.id);
          save();
          render();
          closeActionMenus();
          if (list) setNav('playlists');
        }})
      );
      menu.hidden = false;
      $('addListAction').setAttribute('aria-expanded', 'true');
    });

    $('shareAction').addEventListener('click', async () => {
      const s = song(current);
      if (!s || s.type !== 'yt') { say('Sharing is only for YouTube links.'); return; }
      const ok = await copyText(`https://www.youtube.com/watch?v=${s.id}`);
      say(ok ? 'YouTube link copied.' : 'Could not copy the link.');
    });

    $('moreAction').addEventListener('click', () => {
      const menu = $('moreMenu');
      const wasHidden = menu.hidden;
      closeActionMenus();
      if (!wasHidden) return;
      menu.hidden = false;
      $('moreAction').setAttribute('aria-expanded', 'true');
    });

    $('renameCurrent').addEventListener('click', () => {
      const s = song(current);
      if (!s) { say('Add a song first.'); closeActionMenus(); return; }
      const name = prompt('Song name', s.title)?.trim();
      if (name) { s.title = name; save(); render(); showNow(); }
      closeActionMenus();
    });

    $('deleteCurrent').addEventListener('click', () => {
      const s = song(current);
      if (!s) { say('Add a song first.'); closeActionMenus(); return; }
      closeActionMenus();
      removeSong(s);
    });

    $('moreBackup').addEventListener('click', () => { closeActionMenus(); exportBackup(); });
    $('moreRestore').addEventListener('click', () => { closeActionMenus(); $('importFile').click(); });

    $('play').addEventListener('click', togglePlay);
    $('saverPlay').addEventListener('click', togglePlay);
    $('prev').addEventListener('click', () => step(-1));
    $('saverPrev').addEventListener('click', () => step(-1));
    $('next').addEventListener('click', () => step(1));
    $('saverNext').addEventListener('click', () => step(1));

    $('shuffle').addEventListener('click', () => {
      data.settings.shuffle = !data.settings.shuffle;
      $('shuffle').classList.toggle('on', data.settings.shuffle);
      $('shuffle').setAttribute('aria-pressed', String(data.settings.shuffle));
      history = [];
      save();
    });

    $('repeat').addEventListener('click', () => {
      repeat = (repeat + 1) % 3;
      data.settings.repeat = repeat;
      applySettings();
      save();
    });

    $('volume').addEventListener('input', event => {
      const v = +event.target.value;
      if (v > 0) lastVolume = v;
      data.settings.volume = v;
      updateVolumeUI(v);
      audio.volume = v / 100;
      if (yReady && yPlayer) yPlayer.setVolume(v);
      save();
    });

    $('muteBtn').addEventListener('click', () => {
      const currentVol = +$('volume').value;
      const next = currentVol > 0 ? 0 : (lastVolume || 80);
      if (currentVol > 0) lastVolume = currentVol;
      data.settings.volume = next;
      updateVolumeUI(next);
      audio.volume = next / 100;
      if (yReady && yPlayer) yPlayer.setVolume(next);
      save();
    });

    $('seek').addEventListener('input', event => {
      seeking = true;
      setRangeFill(event.target);
    });
    $('seek').addEventListener('change', event => {
      seeking = false;
      setRangeFill(event.target);
      seekTo(+event.target.value / 1000 * duration());
    });

    $('ytClose').addEventListener('click', () => showYtDock(false));
    $('export').addEventListener('click', exportBackup);
    $('importBtn').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', event => {
      const file = event.target.files[0];
      if (file) importBackup(file);
      event.target.value = '';
    });

    $('saverBtn').addEventListener('click', toggleSaver);
    $('saverExit').addEventListener('click', exitSaver);

    audio.addEventListener('play', () => {
      if (currentEngine !== 'file') return;
      setupAnalyser();
      audioCtx?.resume?.().catch(() => {});
      if (!barRaf) drawBars();
      setPlayingUI(true);
    });
    audio.addEventListener('pause', () => { if (currentEngine === 'file') setPlayingUI(false); });
    audio.addEventListener('ended', () => {
      if (currentEngine !== 'file') return;
      setPlayingUI(false);
      if (repeat === 2) { audio.currentTime = 0; audio.play().catch(() => {}); }
      else step(1, true);
    });
    audio.addEventListener('loadedmetadata', () => {
      if (currentEngine !== 'file' || !current) return;
      const s = song(current);
      if (s && Number.isFinite(audio.duration)) {
        s.duration = audio.duration;
        save();
        $('total').textContent = fmt(audio.duration);
      }
    });
    audio.addEventListener('error', () => {
      if (currentEngine === 'file') say('That file could not be played.');
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && saverOn) { exitSaver(); return; }
      const tag = event.target.tagName;
      if (event.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) {
        event.preventDefault();
        togglePlay();
      }
    });

    document.addEventListener('visibilitychange', () => {
      const visibleTab = document.visibilityState === 'visible';
      document.body.classList.toggle('waves-paused', !visibleTab);
      if (visibleTab && isPlaying()) requestWake();
    });

    window.addEventListener('offline', () => {
      render();
      showNow();
      if (currentEngine === 'yt') {
        try { yPlayer?.pauseVideo(); }
        catch { /* ignore */ }
        say('Needs internet');
      }
    });
    window.addEventListener('online', () => {
      render();
      showNow();
      if (current && song(current)?.type === 'yt') {
        showYtDock(true);
        ensureYouTube().catch(() => {});
      }
    });

    document.addEventListener('pointerdown', askPersist, {once: true, passive: true});
    document.addEventListener('keydown', askPersist, {once: true});
  }

  function setupSpin() {
    if (reduce || typeof $('labelDisc').animate !== 'function') return;
    spinAnim = $('labelDisc').animate(
      [{transform: 'rotate(0deg)'}, {transform: 'rotate(360deg)'}],
      {duration: 4000, iterations: Infinity, easing: 'linear'}
    );
    spinAnim.pause();
    spinAnim.playbackRate = 0;
  }

  function registerSW() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async function init() {
    $('progressRing').style.strokeDasharray = String(RING_C);
    $('progressRing').style.strokeDashoffset = String(RING_C);
    applySettings();
    bind();
    setupInk();
    setupWaves();
    setupAssets();
    setupTonearm();
    setupSaver();
    setupSpin();
    render();
    showNow();
    resetProgress();

    try {
      await loadStoredFiles();
      render();
      showNow();
    } catch {
      say('My files storage is unavailable in this browser.');
    }

    if (current && song(current)?.type === 'yt' && navigator.onLine) {
      showYtDock(true);
      ensureYouTube().catch(() => {});
    }

    setInterval(() => {
      const d = duration();
      paintProgress(position(), d);
    }, 250);

    registerSW();
  }

  init();
})();
