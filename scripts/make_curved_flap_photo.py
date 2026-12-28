"""Curved flap back pocket, reference photo (Daniel 2026-12-28: "make a back
pocket reference photo for curved flap").

ChatGPT's curved flap page (assets/reference/pants/b-bp-peach.webp) had plain
rounded flaps; Daniel's drawing (pants-bpocket-new-peach.jpg) sweeps into a
small point in the middle. This lays flaps of the drawing's shape on the
no-pocket back photo, out of the photo's own cloth, with the button of the
square waistband tab page. Same shape as PANTS_BV_FLAP_PATH in
jacket-studio.js.

Run: python3 scripts/make_curved_flap_photo.py out.png
"""
from PIL import Image, ImageDraw
from scipy import ndimage
import numpy as np
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'reference', 'pants-2x')
S = 4  # output pixels per photo unit (the 2x page, doubled)
FLAPS = [(68, 228, 198, 226), (299, 225, 430, 227.5)]
CROP = (30, 95, 465, 420)


def load(n):
    im = Image.open(os.path.join(SRC, n + '.webp')).convert('RGB')
    return np.asarray(im.resize((im.width * S // 2, im.height * S // 2), Image.LANCZOS)).astype(np.float32)


def bez(*p):
    t = np.linspace(0, 1, 60)[:, None]; p = np.array(p, float)
    if len(p) == 3: return (1 - t) ** 2 * p[0] + 2 * t * (1 - t) * p[1] + t * t * p[2]
    return (1 - t) ** 3 * p[0] + 3 * t * (1 - t) ** 2 * p[1] + 3 * t * t * (1 - t) * p[2] + t ** 3 * p[3]


def outline(w):
    c = w / 2.0
    half = np.vstack([[(0, 0), (0, 21)], bez((0, 21), (0, 31), (14, 34)), bez((14, 34), (c * .55, 37.5), (c * .84, 39), (c, 48))])
    return np.vstack([half, (half * [-1, 1] + [w, 0])[::-1]])


out = load('b-base')
H, W = out.shape[:2]
cloth = out.copy()
btn = load('f-tab-square')
for x0, y0, x1, y1 in FLAPS:
    w = x1 - x0
    P = outline(w); P = np.c_[P[:, 0] + x0, P[:, 1] + y0 + P[:, 0] * (y1 - y0) / w] * S
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).polygon([tuple(q) for q in P], fill=255)
    m = ndimage.gaussian_filter(np.asarray(m) / 255.0, 0.9)
    sh = ndimage.shift(ndimage.gaussian_filter(m, 2.4 * S), (2.2 * S, 0.4 * S), order=1)
    tight = ndimage.shift(ndimage.gaussian_filter(m, 0.6 * S), (0.8 * S, 0), order=1)
    out *= (1 - 0.5 * np.maximum(sh, tight) * (1 - m))[..., None]
    # The flap: the seat's cloth, a second layer catching a little more light
    # toward its lower edge, with a rolled rim and a line of edge stitching.
    dist = ndimage.distance_transform_edt(m > 0.5) / S
    lit = 1.05 + 0.10 * np.exp(-((dist - 1.6) / 1.1) ** 2) - 0.30 * np.exp(-(dist / 0.55) ** 2) - 0.13 * np.exp(-((dist - 3.4) / 0.35) ** 2)
    out = out * (1 - m[..., None]) + np.roll(cloth, -52 * S, axis=0) * lit[..., None] * m[..., None]
    # Top seam and buttonhole.
    d = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(d)
    dr.line([(x0 * S, y0 * S), (x1 * S, y1 * S)], fill=230, width=int(1.1 * S))
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0 + 27
    dr.line([(cx * S, (cy - 17) * S), (cx * S, (cy - 8) * S)], fill=200, width=int(1.0 * S))
    out *= (1 - 0.72 * ndimage.gaussian_filter(np.asarray(d) / 255.0, 0.35 * S))[..., None]
    # The button, a real one, with its small shadow.
    r, bx, by, br = 8.4, 218.4, 153.6, 10.9
    n = int(r * 2 * S) + 8; bs = int(br * 2 * S * n / (r * 2 * S))
    a = Image.fromarray(btn[int(by * S - bs / 2):int(by * S - bs / 2) + bs, int(bx * S - bs / 2):int(bx * S - bs / 2) + bs].astype(np.uint8)).resize((n, n), Image.LANCZOS)
    yy, xx = np.mgrid[0:n, 0:n]
    ma = np.clip(r * S - np.hypot(xx + .5 - n / 2, yy + .5 - n / 2) + .5, 0, 1)
    X, Y = int(cx * S - n / 2), int(cy * S - n / 2)
    full = np.zeros((H, W)); full[Y:Y + n, X:X + n] = ma
    out *= (1 - 0.55 * ndimage.shift(ndimage.gaussian_filter(full, 1.2 * S), (1.3 * S, 0.3 * S), order=1) * (1 - full))[..., None]
    out[Y:Y + n, X:X + n] = out[Y:Y + n, X:X + n] * (1 - ma[..., None]) + np.asarray(a) * ma[..., None]
im = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).crop([v * S for v in CROP])
im.save(sys.argv[1])
