# Browser checks

These scripts drive Chrome through the DevTools Protocol using Node's built-in `WebSocket`. They create and modify test data in the browser profile, so use a throwaway profile.

## Prereqs

- Node 18+ (tested with Node 26)
- Chrome or Edge
- Python for the static server

## Start the app and a debug browser

```bash
python -m http.server 8765
```

In another terminal, start Chrome with remote debugging (Windows path shown):

```bash
"C:\Program Files\Google\Chrome\Application\chrome.exe" ^
  --headless=new ^
  --remote-debugging-port=9222 ^
  --remote-allow-origins=* ^
  --user-data-dir=C:\tmp\musicbox-test-profile ^
  about:blank
```

## Run the checks

```bash
node tests/browser-check.mjs
node tests/feature-check.mjs
node tests/dial-check.mjs
node tests/motion-check.mjs
node tests/gap-check.mjs
```

Run them in order; later scripts reuse the library state created by earlier ones.

`fixtures/tiny-song.mp3` is a short silent-ish sine wave with an `.mp3` name so the file picker accepts it. Regenerate it with:

```bash
python tests/make-fixture.py
```

The checks cover migration, layout at 360/1440, ink waves, tonearm seeking, screen saver, PWA caching, offline file playback, YouTube sizing, all kept library features, Media Session, persistent storage, Wake Lock and reduced motion.
