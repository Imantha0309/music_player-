const CACHE = 'musicbox-v9';

const CORE = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './assets/fonts/ui.woff2',
  './assets/fonts/mono.woff2',
  './assets/fonts/OFL-Quicksand.txt',
  './assets/fonts/OFL-DMMono.txt'
];

// Optional art is cached when present. A missing file never blocks install.
const ART = [
  './assets/images/logo-wave.svg',
  './assets/images/vinyl-record.png',
  './assets/images/vinyl-label.png',
  './assets/images/tonearm.png',
  './assets/images/tonearm-base.png',
  './assets/images/cover-fallback.png',
  './assets/icons/youtube.svg',
  './assets/icons/app-192.png',
  './assets/icons/app-512.png',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.allSettled([...CORE, ...ART].map(url => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html').then(hit => hit || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
