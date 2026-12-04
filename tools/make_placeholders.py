"""Create the exact-size placeholder assets and WOFF2 fonts for My Music Box.

Placeholders are intentionally plain dashed boxes with their filename. Replace any
placeholder with real artwork of the same filename; no code change is needed.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
IMAGES = ROOT / "assets" / "images"
ICONS = ROOT / "assets" / "icons"
FONTS = ROOT / "assets" / "fonts"

PNG_PLACEHOLDERS = [
    (IMAGES / "vinyl-record.png", (1024, 1024), "vinyl-record.png | 1024x1024"),
    (IMAGES / "vinyl-label.png", (320, 320), "vinyl-label.png | 320x320"),
    (IMAGES / "tonearm.png", (320, 800), "tonearm.png | 320x800"),
    (IMAGES / "tonearm-base.png", (192, 192), "tonearm-base.png | 192x192"),
    (IMAGES / "cover-fallback.png", (256, 256), "cover-fallback.png | 256x256"),
    (ICONS / "app-192.png", (192, 192), "app-192.png | 192x192"),
    (ICONS / "app-512.png", (512, 512), "app-512.png | 512x512"),
]

SVG_PLACEHOLDERS = [
    (IMAGES / "logo-wave.svg", (48, 32), "logo-wave.svg", "header logo"),
    (ICONS / "youtube.svg", (32, 24), "youtube.svg", "official YouTube icon"),
]


def dashed_line(draw: ImageDraw.ImageDraw, start, end, fill, width=2, dash=10, gap=6):
    x1, y1 = start
    x2, y2 = end
    if x1 == x2:
        y = y1
        while y < y2:
            draw.line((x1, y, x1, min(y + dash, y2)), fill=fill, width=width)
            y += dash + gap
    else:
        x = x1
        while x < x2:
            draw.line((x, y1, min(x + dash, x2), y1), fill=fill, width=width)
            x += dash + gap


def make_png(path: Path, size: tuple[int, int], label: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGBA", size, (254, 249, 248, 255))
    draw = ImageDraw.Draw(img)
    inset = max(6, min(size) // 24)
    box = [inset, inset, size[0] - inset - 1, size[1] - inset - 1]
    fill = (155, 91, 50, 255)
    dashed_line(draw, (box[0], box[1]), (box[2], box[1]), fill)
    dashed_line(draw, (box[2], box[1]), (box[2], box[3]), fill)
    dashed_line(draw, (box[2], box[3]), (box[0], box[3]), fill)
    dashed_line(draw, (box[0], box[3]), (box[0], box[1]), fill)
    text = label.split(" | ")[0]
    font = None
    for name in ("C:/Windows/Fonts/arial.ttf", "DejaVuSans.ttf"):
        try:
            font = ImageFont.truetype(name, size=max(12, min(size) // 12))
            break
        except OSError:
            continue
    if font is None:
        font = ImageFont.load_default()
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text(((size[0] - tw) / 2, (size[1] - th) / 2 - th / 2), text, fill=(115, 65, 34, 255), font=font)
    img.save(path)


def make_svg(path: Path, size: tuple[int, int], name: str, description: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    w, h = size
    fs = 8 if w <= 48 else 10
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-label="{name} placeholder">
  <rect x="1" y="1" width="{w - 2}" height="{h - 2}" rx="3" fill="#fef9f8" stroke="#9b5b32" stroke-width="2" stroke-dasharray="4 3"/>
  <text x="{w / 2}" y="{h / 2}" fill="#734122" font-family="monospace" font-size="{fs}" text-anchor="middle" dominant-baseline="middle">{name}</text>
  <title>{name} — {description} placeholder</title>
</svg>
'''
    path.write_text(svg, encoding="utf-8")


def make_fonts() -> None:
    for source, target in [("Quicksand.ttf", "ui.woff2"), ("DMMono-Regular.ttf", "mono.woff2")]:
        font = TTFont(FONTS / source)
        font.flavor = "woff2"
        font.save(FONTS / target)


if __name__ == "__main__":
    for path, size, label in PNG_PLACEHOLDERS:
        make_png(path, size, label)
    for path, size, name, description in SVG_PLACEHOLDERS:
        make_svg(path, size, name, description)
    make_fonts()
    print("placeholders and fonts ready")
