"""Buttons as they look sewn on: assets/button-sewn-<code>.webp for every
assets/button-photo-<code>.jpg (Daniel 2026-12-31: "Now make selected buttons
more realistic").

The shop photos show the button loose: a clear plastic loop in the middle and
holes that let the white table through. Here the middle is filled from the
button around it and four dark holes are cut where the drawn suit's thread
crosses (HOLE in jacket-studio.js button()); the white table is cut away.
A new button color: run this again for its photo and bump SEWN_V there.

Run from the repo root: python3 scripts/make_sewn_buttons.py [code ...]"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
import glob
import re
import sys

S, UP, CX, CY, R = 240, 3, 179.5, 180.0, 146.5
HOLE_AT, HOLE_R = 0.235, 0.095
# How far out from the middle is filled (0.44 of the radius for most). Photos
# sewn with two bars, or with big holes, reach further.
FILL = {'kg220': 0.58, 'kg221': 0.58, 'kg222': 0.58, 'kg243': 0.58, 'ksz448': 0.52, 'ksz199': 0.5,
        # A middle of its own color: stay inside it.
        'kg190': 0.385, 'kg191': 0.385, 'kg192': 0.385, 'kg237': 0.385}
only = set(sys.argv[1:])
yy, xx = np.mgrid[0:360, 0:360]
rr = np.hypot(xx - CX, yy - CY) / R
n = S * UP; c = n / 2


def disc(items, blur):
    m = Image.new('L', (n, n), 0); d = ImageDraw.Draw(m)
    for x, y, r in items: d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(blur))).astype(np.float32)[..., None] / 255


at = [(c + sx * c * HOLE_AT, c + sy * c * HOLE_AT) for sx in (-1, 1) for sy in (-1, 1)]
holes = disc([(x, y, c * HOLE_R) for x, y in at], 2)
lit = disc([(x + 4, y + 5, c * HOLE_R * 1.13) for x, y in at], 4)
dim = disc([(x - 3, y - 4, c * HOLE_R * 1.13) for x, y in at], 4)
alpha = disc([(c, c, c - 2)], 1)[..., 0]
for f in sorted(glob.glob('assets/button-photo-*.jpg')):
    code = re.search(r'photo-(.*)\.jpg', f).group(1)
    if only and code not in only: continue
    a = np.asarray(Image.open(f).convert('RGB').resize((360, 360))).astype(np.float32)
    q = FILL.get(code, 0.44)
    # (Only the middle of the photo is worked on, for speed.)
    whole, a = a, a[80:280, 80:280].copy()
    rc = rr[80:280, 80:280]
    hole = rc < q
    ring = (rc >= q) & (rc < q + 0.05)
    a[hole] = np.median(a[ring], 0)
    # Coarse to fine, so the middle settles in few steps.
    for step, turns in ((8, 60), (4, 80), (2, 100), (1, 120)):
        for _ in range(turns):
            m = (np.roll(a, step, 0) + np.roll(a, -step, 0) + np.roll(a, step, 1) + np.roll(a, -step, 1)) / 4
            a[hole] = m[hole]
    whole[80:280, 80:280] = a; a = whole
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((n, n), Image.LANCZOS, box=(CX - R, CY - R, CX + R, CY + R))
    b = np.asarray(im).astype(np.float32)
    b = b * (1 - 0.25 * dim)
    b = b + (255 - b) * 0.22 * lit
    b = b * (1 - holes) + b * 0.13 * holes
    out = np.dstack([np.clip(b, 0, 255), alpha * 255]).astype(np.uint8)
    Image.fromarray(out, 'RGBA').resize((S, S), Image.LANCZOS).save('assets/button-sewn-%s.webp' % code, quality=88, method=6)
