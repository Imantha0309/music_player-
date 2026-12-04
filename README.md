# music_player-

## My Music Box

A tiny offline-first music player for your own MP3/M4A files and YouTube links.

### Run it

The app must be served over HTTP for the service worker, IndexedDB and YouTube iframe to work:

```bash
python -m http.server 8765
# open http://localhost:8765
```

### What it does

- Keeps the original `musicbox-v1` localStorage library (songs, playlists, favourites).
- Stores your own MP3/M4A files in IndexedDB; they play with `<audio>` and work offline.
- Plays YouTube links in the official IFrame Player. YouTube songs need internet and show **Needs internet** offline.
- Supports search, rename, delete, shuffle, repeat, playlists, backup and restore.
- Installable PWA with self-hosted fonts/icons and a service worker cache.
- Full-screen screen saver with fading controls, Wake Lock and a small YouTube corner.
- Reduced-motion friendly.
- Warm light/dark themes with a remembered sun/moon choice, animated SVG background waves, and drop-in art placeholders listed in [`assets/README.md`](assets/README.md).

### Browser checks

See [`tests/README.md`](tests/README.md) for the reproducible Chrome/DevTools checks.
