"""Builds the cloth tiles the suit picture (jacket-studio.js) is dressed in.

One seamless tile per fabric in catalog.js, cut from the factory's real swatch
photo (FABRIC_ZOOM_MAP). Unlike the first tiles (make_jacket_textures.py, now
gone), nothing is mirrored: mirroring paired the stripes up, folded the checks
and turned every twill into diamonds. Instead the photo is trimmed to where its
own pattern repeats, and the two ends are joined along the least visible seam.

  - Scale: every photo shows about 150 px per cm of cloth. All tiles are saved
    at PX_CM pixels per cm (CLOTH_PX_CM in jacket-studio.js must match), so the
    suit wears stripes and checks at their real size.
  - Colour: each tile keeps the exact average colour of its photo, except the
    blacks whose photo has a green cast (TRUE_BLACK): those are made neutral.

Output: assets/jacket-cloth-<slug>.webp (slug of the jacket-fabric-*.jpg).
Also the small swatches of the Fabric step, assets/fabric-chip-<slug>.webp:
CHIP_CM of the same cloth, with its lines centred.
Needs numpy, opencv-python-headless, Pillow and node. From the repo root:
  python3 scripts/make_jacket_cloth.py [code,code]
  python3 scripts/make_jacket_cloth.py --chips   (only the small swatches)
"""
import json
import os
import subprocess
import sys
from multiprocessing import Pool

import cv2
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_PX_CM = 150
PX_CM = 64
CHIP_CM = (6, 4)
CHIP_PX = (264, 176)
OVER = 36  # overlap joined by the seam, in tile pixels

# Blacks the camera saw as slightly green. On a whole suit it shows (Daniel,
# 2026-12-27: "Black solid fabric looking green on full preview"), so they keep
# their darkness and lose the tint. Their hex in catalog.js is neutral too.
TRUE_BLACK = {
    "26L8.DBT6768", "26SU128.DBV5314", "26VB059.DAY9284", "26VB111.DAY9294",
    "26SU218.DBV3529", "26SU204.DPP0191", "26VB084.DAY9132", "26VB082.DAY9151",
    "26SU237.DZZ0134", "26SU242.DZZ0054", "26SU231.DZZ0130",
}

JS = """const s=require('fs').readFileSync(process.argv[1],'utf8');
const r=new Function(s+';return [JACKET_CATALOG.fabric.options,FABRIC_ZOOM_MAP,FABRIC_ZOOM_TILE_SIZE]')();
console.log(JSON.stringify(r[0].map(o=>({name:o.name,img:o.img,pattern:o.pattern,z:r[1][o.name],size:r[2]}))))"""


def photo(f):
    """The real swatch photo (never the widened close-up, a repeat of it)."""
    z = f["z"]
    path = z["sprite"].replace("fabric-zoom-wide-", "fabric-zoom-")
    im = Image.open(os.path.join(ROOT, path)).convert("RGB")
    if "sprite" in path:
        t = z.get("tile", f["size"])
        x, y = z["col"] * t, z["row"] * t
        im = im.crop((x, y, x + t, y + t))
    m = 12  # the photo's outermost pixels can be soft
    im = im.crop((m, m, im.width - m, im.height - m))
    k = PX_CM / SRC_PX_CM
    return cv2.resize(np.asarray(im), None, fx=k, fy=k, interpolation=cv2.INTER_AREA).astype(np.float32)


def gray(a):
    return a @ np.float32([0.3, 0.59, 0.11])


def high(g, s=10):
    return g - cv2.GaussianBlur(g, (0, 0), s)


def level(a):
    """Even out the photo's lighting (a smooth slope, not the pattern)."""
    h, w = a.shape[:2]
    y, x = np.mgrid[-1:1:h * 1j, -1:1:w * 1j]
    B = np.stack([np.ones_like(x), x, y, x * y, x * x, y * y], -1).reshape(-1, 6)
    for c in range(3):
        v = a[..., c].reshape(-1)
        co, *_ = np.linalg.lstsq(B[::7], v[::7], rcond=None)
        a[..., c] *= (v.mean() / np.maximum(B @ co, 1)).reshape(h, w)
    return a


def straighten(a):
    """Turn away any lean, so stripes run true and the tile can repeat."""
    h, w = a.shape[:2]
    g = high(gray(a))
    best = {}
    for ax in (0, 1):
        q = g if ax == 0 else g.T
        n, m = q.shape
        rng = np.arange(-0.03, 0.0301, 0.002)
        sc = []
        for s in rng:
            M = np.float32([[1, s, -s * n / 2], [0, 1, 0]])
            p = cv2.warpAffine(q, M, (m, n), borderMode=cv2.BORDER_REFLECT)
            sc.append(p[:, 20:-20].mean(0).var())
        i = int(np.argmax(sc))
        best[ax] = float(rng[i]) if sc[i] > 1.15 * sc[len(rng) // 2] else 0.0
    sx, sy = best[0], best[1]
    M = np.float32([[1, sx, -sx * h / 2], [sy, 1, -sy * w / 2]])
    if sx or sy:
        a = cv2.warpAffine(a, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
        c = int(np.ceil(max(abs(sx) * h, abs(sy) * w) / 2)) + 1
        a = a[c:h - c, c:w - c]
    return a


def true_lines(a):
    """Take the ripple out of the upright lines (the cloth lay a little wavy
    under the camera; on a suit every stripe hangs straight)."""
    h, w = a.shape[:2]
    for _ in range(2):
        g = high(cv2.GaussianBlur(gray(a), (0, 0), 1), 12)
        ref = g.mean(0)
        if ref.var() < 0.04 * g.var():
            return a  # no clear lines to go by
        band = cv2.GaussianBlur(g, (0, 0), sigmaX=0.01, sigmaY=7)
        steps = np.arange(-5, 5.01, 0.5)
        xs = np.arange(w, dtype=np.float32)
        score = np.stack([(band[:, 8:-8] * np.interp(xs - d, xs, ref)[8:-8]).sum(1) for d in steps], 1)
        shift = cv2.GaussianBlur(steps[score.argmax(1)].astype(np.float32)[:, None], (0, 0), sigmaX=0.01, sigmaY=8)
        mx = xs[None] + shift
        my = np.repeat(np.arange(h, dtype=np.float32)[:, None], w, 1)
        a = cv2.remap(a, mx.astype(np.float32), my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
    return a[:, 5:-5]


def repeat_at(a):
    """The longest-fitting width after which the cloth looks like itself."""
    w = a.shape[1]
    g0 = gray(a)
    layers = [high(g0, 6), high(cv2.GaussianBlur(g0, (0, 0), 2.5), 40)]
    best = (-9, w - OVER)
    for d in range(int(w * 0.42), w - OVER + 1):
        s = 0
        for g in layers:
            A, B = g[:, :w - d], g[:, d:]
            s += (A * B).mean() / np.sqrt((A * A).mean() * (B * B).mean() + 1e-6)
        s += 0.12 * d / w  # of equals, the longer piece of real cloth
        best = max(best, (s, d))
    return best[1]


def join(a, d):
    """Cut a to width d; its end runs back into its start along the seam."""
    A, B = a[:, :OVER], a[:, d:d + OVER]
    e = cv2.GaussianBlur(((A - B) ** 2).sum(2), (0, 0), 1)
    h = len(e)
    cost = e.copy()
    for y in range(1, h):
        p = np.pad(cost[y - 1], 1, constant_values=1e18)
        cost[y] += np.minimum(np.minimum(p[:-2], p[1:-1]), p[2:])
    path = np.zeros(h, int)
    path[-1] = 4 + int(np.argmin(cost[-1, 4:-4]))
    for y in range(h - 2, -1, -1):
        lo = max(4, path[y + 1] - 1)
        path[y] = lo + int(np.argmin(cost[y, lo:min(OVER - 4, path[y + 1] + 2)]))
    m = np.clip((np.arange(OVER)[None] - path[:, None]) / 2.0 + 0.5, 0, 1)[..., None]
    out = a[:, :d].copy()
    out[:, :OVER] = A * m + B * (1 - m)
    return out


def wrap_blur(a, s):
    p = int(3 * s) + 1
    b = cv2.copyMakeBorder(a, p, p, p, p, cv2.BORDER_WRAP)
    return cv2.GaussianBlur(b, (0, 0), s)[p:-p, p:-p]


def slug_of(f):
    return os.path.basename(f["img"]).replace("jacket-fabric-", "").replace(".jpg", "")


def centred(profile, n):
    """The start of the n-long piece that looks the most alike both ways."""
    p = profile - profile.mean()
    best = (-9, 0)
    for x in range(len(p)):
        q = np.take(p, range(x, x + n), mode="wrap")
        best = max(best, ((q * q[::-1]).mean() / (q.var() + 1e-6), x))
    return best[1]


def chip(f):
    """The Fabric step's small swatch, from the finished tile."""
    if not f["z"]:
        return f["name"], "no photo"
    path = os.path.join(ROOT, "assets", "jacket-cloth-" + slug_of(f) + ".webp")
    a = np.asarray(Image.open(path).convert("RGB"))
    w, h = CHIP_CM[0] * PX_CM, CHIP_CM[1] * PX_CM
    x = y = 0
    if f["pattern"] != "Solid":
        g = cv2.GaussianBlur(gray(a.astype(np.float32)), (0, 0), 2)
        x = centred(g.mean(0), w)
        if f["pattern"] == "Plaid":
            y = centred(g.mean(1), h)
    a = a.take(range(y, y + h), 0, mode="wrap").take(range(x, x + w), 1, mode="wrap")
    im = Image.fromarray(a).resize(CHIP_PX, Image.LANCZOS)
    im.save(os.path.join(ROOT, "assets", "fabric-chip-" + slug_of(f) + ".webp"), "WEBP", quality=82, method=6)
    return f["name"], "chip"


def build(f):
    if not f["z"]:
        return f["name"], "no photo"
    a = photo(f)
    if f["name"] in TRUE_BLACK:
        a = np.repeat(gray(a)[..., None], 3, 2)
    mean = a.reshape(-1, 3).mean(0)
    a = level(a)
    if f["pattern"] != "Solid":
        a = straighten(a)
    if f["pattern"] in ("Pinstripe", "Plaid"):
        a = true_lines(a)
    if f["pattern"] == "Plaid":
        a = true_lines(a.transpose(1, 0, 2)).transpose(1, 0, 2)
    a = join(a, repeat_at(a))
    a = a.transpose(1, 0, 2)
    a = join(a, repeat_at(a)).transpose(1, 0, 2)
    if f["pattern"] in ("Solid", "Herringbone"):
        # Hold the swatch's cloudy patches back: repeated over a whole suit
        # they read as blotches (all of the colour, which is the photo's own
        # compression, and most of the light). Yarn and weave stay as they are.
        solid = f["pattern"] == "Solid"
        low = wrap_blur(a, 11 if solid else 24) - a.reshape(-1, 3).mean(0)
        light = gray(low)[..., None]
        a = a - (low - light) - (0.75 if solid else 0.5) * light
    for _ in range(3):
        a = np.clip(a + mean - a.reshape(-1, 3).mean(0), 0, 255)
    out = os.path.join(ROOT, "assets", "jacket-cloth-" + slug_of(f) + ".webp")
    Image.fromarray(np.round(a).astype(np.uint8)).save(out, "WEBP", quality=88, method=4)
    chip(f)
    return f["name"], "%dx%d" % (a.shape[1], a.shape[0])


if __name__ == "__main__":
    fabrics = json.loads(subprocess.check_output(["node", "-e", JS, os.path.join(ROOT, "catalog.js")]))
    args = [a for a in sys.argv[1:] if a != "--chips"]
    if args:
        want = args[0].split(",")
        fabrics = [f for f in fabrics if f["name"] in want]
    cv2.setNumThreads(1)
    with Pool() as pool:
        for name, note in pool.imap(chip if "--chips" in sys.argv else build, fabrics):
            print(name, note)
