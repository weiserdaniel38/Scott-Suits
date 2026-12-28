"""Patterned linings: seamless, true-size tiles that paint the suit drawing.

Daniel (2026-12-28) sent photos of the inside of two finished jackets: "This is
how the lining is patterned". On them the print runs on without a break, right
way up, at its real size. The drawing used to repeat a small square crop
(lining-<code>.jpg), about 1.7 times too big and with a hard line at every
repeat.

This reads assets/lining-zoom-<code>.jpg (the whole photographed piece) and
writes assets/lining-tile-<code>.jpg, PX_CM pixels per centimetre. The width
and height of the repeat are chosen where the photo best continues into itself
(the print's own repeat when the photo holds one), and the join runs along the
least visible path through the overlap.

Scale: the same orchid (FLLYH153) is 3.8 cm across on the finished jacket
(measured against its 14 cm chest pocket) and 0.26 of the photo's width, so a
photo is about 14.7 cm wide.

Usage: make_lining_tiles.py [CODE ...]     (needs Pillow and numpy)
"""
import glob
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageFilter

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")
PHOTO_CM = 14.7
PX_CM = 32
MIN_OVERLAP = PX_CM // 2
# Added to every join's cost. Low, so the print's own repeat wins; high for
# the figures on plain ground below, where a perfect join on the bare ground
# would cut a figure away.
FLOOR = 0.0
SPARSE = {"FLLDL093"}
# The print repeats just over twice across the photo: use one repeat (start
# and share of the photo's width, clear of a cut figure), not the whole photo.
SHORT = {"FLLYH186": (0, 0.52), "FLLYH188": (0.25, 0.52)}


def level(a):
    """Take out the photo's uneven light (a plane), keep the print."""
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    A = np.c_[x.ravel() / w - .5, y.ravel() / h - .5, np.ones(h * w)]
    l = a.mean(2).ravel()
    k = np.linalg.lstsq(A, l, rcond=None)[0]
    fit = (A @ k).reshape(h, w)
    gain = np.clip(k[2] / np.maximum(fit, 1), 0.85, 1.18)
    return np.clip(a * gain[..., None], 0, 255)


def cut(err):
    """Cheapest top to bottom path that starts and ends in the same column."""
    h, w = err.shape
    e = np.concatenate([err] * 3)
    D = e.copy()
    for y in range(1, len(D)):
        p = np.pad(D[y - 1], 1, constant_values=1e9)
        D[y] += np.minimum(np.minimum(p[:-2], p[1:-1]), p[2:])
    path = np.zeros(len(D), int)
    path[-1] = D[-1].argmin()
    for y in range(len(D) - 2, -1, -1):
        x = path[y + 1]
        lo = max(0, x - 1)
        path[y] = lo + D[y, lo:x + 2].argmin()
    p = path[h:2 * h]
    return p, err[np.arange(h), p].mean()


def soften(a, scale=1):
    im = Image.fromarray(a.astype(np.uint8)).filter(ImageFilter.GaussianBlur(1))
    if scale > 1:
        im = im.resize((im.width // scale, im.height // scale), Image.BOX)
    return np.asarray(im).astype(np.float32)


def join(img, T):
    w = img.shape[1]
    p, c = cut(np.abs(img[:, T:] - img[:, :w - T]).mean(2) + 0.5)
    # A bigger piece of the print wins when it joins about as well.
    return (c + FLOOR) * (1 + 2.5 * (1 - T / w)), p


def wrap_x(a):
    """Make a repeat across: returns the tile. Searched at half size first."""
    w = a.shape[1]
    half, full = soften(a, 2), soften(a)
    hw = half.shape[1]
    t = min(range((hw + 1) // 2, hw - MIN_OVERLAP // 2 + 1), key=lambda T: join(half, T)[0]) * 2
    lo, hi = (w + 1) // 2, w - MIN_OVERLAP
    c, T, p = min(((*join(full, T)[:1], T, join(full, T)[1]) for T in range(max(lo, t - 2), min(hi, t + 3) + 1)), key=lambda r: r[0])
    out = a[:, :T].copy()
    ov = w - T
    xs = np.arange(ov)[None, :]
    # left of the path: the photo carried on past T; right of it: its start
    m = np.clip((p[:, None] - xs) / 3.0 + .5, 0, 1)[..., None]
    out[:, :ov] = a[:, T:] * m + a[:, :ov] * (1 - m)
    return out, c


def make(code):
    global FLOOR
    FLOOR = 4.0 if code in SPARSE else 0.0
    im = Image.open(os.path.join(ASSETS, "lining-zoom-%s.jpg" % code)).convert("RGB")
    k = PHOTO_CM * PX_CM / im.width
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    b = 3
    a = level(np.asarray(im).astype(np.float32)[b:-b, b:-b])
    if code in SHORT:
        x0, w = (round(a.shape[1] * v) for v in SHORT[code])
        a = a[:, x0:x0 + w + MIN_OVERLAP]
    a, cx = wrap_x(a)
    a, cy = wrap_x(a.transpose(1, 0, 2))
    a = a.transpose(1, 0, 2)
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(
        os.path.join(ASSETS, "lining-tile-%s.jpg" % code), quality=84, optimize=True)
    return "%s %dx%d join %.1f %.1f" % (code, a.shape[1], a.shape[0], cx, cy)


if __name__ == "__main__":
    # The linings with a card are the patterned ones; solids have no print.
    codes = sys.argv[1:] or sorted(os.path.basename(f)[12:-4] for f in glob.glob(os.path.join(ASSETS, "lining-card-*.jpg")))
    with Pool() as pool:
        for line in pool.imap(make, codes):
            print(line, flush=True)
