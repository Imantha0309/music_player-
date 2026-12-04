# Assets

The app references every file by its exact filename. Replace a slot with your own file of the same name and no code change is needed. Missing art only affects that decorative slot; the layout and service worker still work.

| File | Size | Format | What it is | Status |
| --- | --- | --- | --- | --- |
| `images/logo-wave.svg` | 48×32 placeholder | SVG | Header logo | Your wave logo is in place (source is 512×128; shown at 112×32). |
| `images/vinyl-record.png` | 1024×1024 | Transparent PNG | Record without label, spins | Your record image is cropped to a square canvas so it never stretches. |
| `images/vinyl-label.png` | 320×320 | Transparent PNG | Centre label, spins | Copied from `Vintage My Music Box Vinyl Label.png`. |
| `images/tonearm.png` | 900×600 | Transparent PNG | Arm and needle, pivot at top | Copied from `Photorealistic Bronze Turntable Tonearm.png`; aligned to the SVG pivot. |
| `images/tonearm-base.png` | 256×256 | Transparent PNG | Fixed pivot base | Copied from `Realistic Turntable Tonearm Base Assembly.png` and cropped to a square canvas. |
| `images/cover-fallback.png` | 256×256 | PNG | Song with no thumbnail | Your cover image is in place. |
| `icons/youtube.svg` | 32×24 | SVG | Official YouTube icon | Still a dashed placeholder — add your own mark. |
| `icons/app-192.png` | 192×192 | PNG | PWA icon | Resized from `My Music Box Turntable Icon.png`. |
| `icons/app-512.png` | 512×512 | PNG | PWA icon | Resized from `My Music Box Turntable Icon.png`. |
| `fonts/ui.woff2` | — | WOFF2 | Rounded UI font | Converted from self-hosted Quicksand TTF. |
| `fonts/mono.woff2` | — | WOFF2 | Monospace font | Converted from self-hosted DMMono TTF. |

Your original long-named images are kept unchanged in `assets/images/`. The copies above exist so the app keeps using the exact filenames from the brief.

Regenerate placeholders and WOFF2 files with:

```bash
python tools/make_placeholders.py
```

Do not download or invent the official YouTube mark; that slot is intentionally left for you to supply.
