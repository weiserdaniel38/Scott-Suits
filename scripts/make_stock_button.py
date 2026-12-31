"""Makes assets/button-stock.webp: the button the drawn suit shows before a
button is picked (or for "Best Match to Fabric"). It is one of our own button
photos turned gray, with its clear plastic loop and see-through holes taken
out and four dark holes put where the picture's thread crosses.
jacket-studio.js (stockButton) tints it to the cloth.
Run from the repo root: python3 scripts/make_stock_button.py"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

SRC, OUT, S = "assets/button-photo-kg239.jpg", "assets/button-stock.webp", 256
im = Image.open(SRC).convert("RGB")
a = np.asarray(im).astype(float)
g = a.mean(2)
# The button's circle: everything clearly darker than the white backdrop.
m = g < 190
ys, xs = np.where(m)
x0, x1 = np.percentile(xs, [0.1, 99.9]); y0, y1 = np.percentile(ys, [0.1, 99.9])
cx, cy, R = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0 + y1 - y0) / 4 - 1.5
yy, xx = np.mgrid[0:g.shape[0], 0:g.shape[1]]
rr = np.hypot(xx - cx, yy - cy) / R
# Fill the middle (loop and holes) smoothly from what surrounds it.
hole = rr < 0.43
f = g.copy(); f[hole] = g[(rr > 0.43) & (rr < 0.5)].mean()
for _ in range(2500):
    n = (np.roll(f, 1, 0) + np.roll(f, -1, 0) + np.roll(f, 1, 1) + np.roll(f, -1, 1)) / 4
    f[hole] = n[hole]
rng = np.random.default_rng(3)
box = (cx - R, cy - R, cx + R, cy + R)
face = Image.fromarray(np.clip(f, 0, 255).astype("uint8")).resize((S * 4, S * 4), Image.LANCZOS, box=box)
# Four holes: a lit lower right lip, then the dark hole.
c, d, h = S * 2, S * 2 * 0.235, S * 2 * 0.105
lip = Image.new("L", face.size, 0); dk = Image.new("L", face.size, 0)
for sx in (-1, 1):
    for sy in (-1, 1):
        x, y = c + sx * d, c + sy * d
        ImageDraw.Draw(lip).ellipse([x - h * 1.14 + 5, y - h * 1.14 + 6, x + h * 1.14 + 5, y + h * 1.14 + 6], fill=120)
        ImageDraw.Draw(dk).ellipse([x - h, y - h, x + h, y + h], fill=240)
face = Image.composite(Image.new("L", face.size, 185), face, lip.filter(ImageFilter.GaussianBlur(5)))
face = Image.composite(Image.new("L", face.size, 8), face, dk.filter(ImageFilter.GaussianBlur(3)))
al = Image.new("L", face.size, 0)
ImageDraw.Draw(al).ellipse([2, 2, S * 4 - 3, S * 4 - 3], fill=255)
face, al = face.resize((S, S), Image.LANCZOS), al.resize((S, S), Image.LANCZOS)
Image.merge("LA", (face, al)).convert("RGBA").save(OUT, quality=90, exact=True)
v = np.asarray(face)[np.asarray(al) > 200]
print("median", np.median(v), "p5/p95", np.percentile(v, [5, 95]), cx, cy, R)
