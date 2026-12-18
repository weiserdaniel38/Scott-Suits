"""Standing pants for the Your Suit picture (jacket-studio.js).

Daniel (2026-12-08) had ChatGPT build a full set of standing-pants photos
from one base image (front: no tab, no belt loops, slant pockets, plain
hem; back: no pockets), editing the exact image one option at a time, so
every page is pixel-aligned with its base. Sources (489 x 1410):

    assets/reference/pants/f-*.webp   front pages (waistband tabs, side
                                      adjusters, belt loops, pleats, front
                                      and watch pockets, pick stitching,
                                      cuffs, ankle zippers)
    assets/reference/pants/b-*.webp   back pages (back pockets)

Like the jacket's views, each base photo's light becomes a shading map
(top half: shadow with the cloth outline as alpha, bottom half:
highlights) that the page fills with the chosen fabric:

    assets/pants-front-shade.webp     assets/pants-back-shade.webp

Every option page is compared with its base: where it differs (plus where
its outline differs, e.g. a side strap that sticks out), that patch of the
page's own shading map is cut out with a feathered edge and packed into a
sprite sheet in the same two-half format. The page draws the base, then
paints each picked option's cells straight over it:

    assets/pants-front-options.webp   assets/pants-back-options.webp

The default back pocket (two slit pockets, a button on each) is built from
the "button on left only" page: its button is lifted (against the
no-buttons page) and put on the right pocket too.

The script prints PANTS_FV_CELLS / PANTS_BV_CELLS for jacket-studio.js:
name -> { s: [x, y, w, h] in its sheet, d: [x, y] in the photo }, plus
detected button centres (dark disc) for cells that have one.

Run: python3 scripts/make_standing_pants.py [check-folder]
"""
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
import numpy as np
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, 'assets', 'reference', 'pants')
CHECK = sys.argv[1] if len(sys.argv) > 1 else None


def u8(a):
    return Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8))


def f32(im):
    return np.asarray(im).astype(np.float32) / 255


def blur(a, s):
    n = max(1, int(np.ceil(3 * s)))
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / s) ** 2); k /= k.sum()
    a = np.asarray(a, np.float32)
    for ax in (0, 1):
        pad = [(0, 0), (0, 0)]; pad[ax] = (n, n)
        q = np.pad(a, pad, mode='edge'); m = a.shape[ax]
        a = sum(k[i] * np.take(q, np.arange(i, i + m), axis=ax) for i in range(2 * n + 1)).astype(np.float32)
    return a


def load(name):
    im = Image.open(os.path.join(SRC, name + '.webp')).convert('RGB')
    return np.asarray(im).astype(np.float32).mean(2)


def cloth_alpha(L, thresh=150):
    """The backdrop (and the soft shadow on it) is bright and joined up:
    flood it from the corners; what is left is cloth."""
    H, W = L.shape
    Ls = blur(L, 0.7)
    bright = u8((Ls > thresh).astype(np.float32))
    fill = bright.copy()
    for seed in ((3, 3), (W - 4, 3), (3, H - 4), (W - 4, H - 4)):
        if fill.getpixel(seed) == 255: ImageDraw.floodfill(fill, seed, 128)
    bg = (np.asarray(fill) == 128).astype(np.float32)
    near = f32(u8(bg).filter(ImageFilter.MaxFilter(5)))
    edge = np.clip((thresh + 16 - Ls) / 32, 0, 1)
    return np.clip(np.where(bg > 0.5, 0, np.where(near > 0.5, edge, 1)), 0, 1)


def shade_map(L, alpha, ref, detail=1.7, grain=1.5, fine=0.6, clean=False, sc=1, parts=False):
    """Brightness against the cloth's own level (see make_folded_pieces.py):
    the photo's grain goes, folds and seams stay and are deepened.

    clean=True (the base maps; Daniel 2026-12-09: "blurry and splotchy and
    not clean and smooth at all like real fabric") also takes out the
    photo's blotches: mid-frequency unevenness is suppressed except where
    it is strong (real crease and fold shadows), speck blobs are dropped
    from the kept detail (a seam or crease is long, a speck is small),
    gaps along a kept line are closed so it reads as one soft fold, and
    the outline rim keeps no detail (its half-cloth pixels read as dirt).
    The option pages stay on the plain path: their patches hold small
    marks a blob filter would eat, like pick stitches and buttonholes."""
    L = np.asarray(Image.fromarray(np.clip(L, 0, 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3 if sc == 1 else 5))).astype(np.float32)
    Lmin = np.asarray(Image.fromarray(np.clip(L, 0, 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5 if sc == 1 else 9))).astype(np.float32)
    Le = np.where(alpha < 0.98, np.minimum(L, Lmin), L)
    base = blur(Le, 6.0 * sc)
    inside = alpha > 0.99
    if clean:
        lo = blur(Le, 22.0 * sc)
        mid = base - lo
        tm = float(np.median(np.abs(mid[inside]))) / 0.6745
        runm = blur(np.abs(mid), 4.0 * sc)
        keepm = np.clip((runm - tm * 1.5) / (tm * 1.5), 0, 1)
        rim = grow(alpha < 0.99, 4 * sc)
        keepm = np.where(rim, 0, keepm)
        # Patchy keepm turns the side-seam shadows into dirty streaks on
        # pale cloth: smoothed, what stays reads as one soft shadow.
        keepm = np.clip(blur(keepm, 6.0 * sc), 0, 1)
        keepm = np.where(rim, 0, keepm)
        base = lo + mid * (0.15 + 0.85 * keepm)
        detail = min(detail, 1.6)
    d = blur(Le, fine * sc) - (blur(Le, 6.0 * sc) if clean else base)
    t = grain * float(np.median(np.abs(d[inside]))) / 0.6745
    run = blur(np.abs(d), 1.6 * sc)
    keep = np.clip((run - t * 0.55) / (t * 0.55), 0, 1)
    if clean:
        kb = keep > 0.25
        lab, n = ndimage.label(kb)
        if n:
            drop = np.zeros(n + 1, bool)
            for i, s in enumerate(ndimage.find_objects(lab), 1):
                h, w = s[0].stop - s[0].start, s[1].stop - s[1].start
                if (lab[s] == i).sum() < 150 * sc * sc and max(h, w) < 40 * sc: drop[i] = True
            kb = kb & ~drop[lab]
        kc = f32(u8(kb.astype(np.float32)).filter(ImageFilter.MaxFilter(7 if sc == 1 else 13)).filter(ImageFilter.MinFilter(7 if sc == 1 else 13))) > 0.5
        keep = np.clip(blur(kc.astype(np.float32), 2.0 * sc) * 1.3, 0, 1)
        keep = np.where(rim, 0, keep)
        d = blur(d, 1.0 * sc)
    if parts:
        # The HD build keeps this map's smooth level and its line mask, and
        # takes the lines themselves from the sharp photo.
        r = np.maximum(base, 1) / ref
        return np.where(r < 1, 1 - (1 - r) * 0.95, r), keep
    Ls = base + d * keep * detail
    r = np.maximum(Ls, 1) / ref
    return np.where(r < 1, 1 - (1 - r) * 0.95, r)


# ---- HD (Daniel 2026-12-18: "No blur clean crisp edges high resolution",
# "Use the generated pics I made you with chat") ------------------------------
# His ChatGPT pages are only 489 px wide, so every seam, tab and button was a
# few soft pixels. Each page is enlarged 4x with Real-ESRGAN (a photo
# enlarger, nothing redrawn; scripts/upscale_pants_photos.py) and kept at 2x in
# assets/reference/pants-2x/. The maps are now built at 2x: the smooth light
# and the "where is a line" mask still come from the proven 1x analysis
# (doubled), the lines themselves and the cloth outline come from the sharp
# 2x page.
SRC2 = os.path.join(ROOT, 'assets', 'reference', 'pants-2x')
K = 2


def gb(a, s):
    return ndimage.gaussian_filter(np.asarray(a, np.float32), s, mode='nearest')


def load2(name):
    return np.asarray(Image.open(os.path.join(SRC2, name + '.webp')).convert('RGB')).astype(np.float32)


def up(a):
    h, w = a.shape
    return np.asarray(Image.fromarray(np.asarray(a, np.float32), 'F').resize((w * K, h * K), Image.BICUBIC))


def cloth_alpha2(L2, thresh=150):
    """cloth_alpha on the sharp 2x page, then the edge redrawn as one smooth
    line (no stair steps along the outline)."""
    H, W = L2.shape
    Ls = gb(L2, 1.0)
    bright = u8((Ls > thresh).astype(np.float32))
    fill = bright.copy()
    for seed in ((3, 3), (W - 4, 3), (3, H - 4), (W - 4, H - 4)):
        if fill.getpixel(seed) == 255: ImageDraw.floodfill(fill, seed, 128)
    bg = (np.asarray(fill) == 128).astype(np.float32)
    a = 1 - bg
    a = gb(a, 1.6)
    return np.clip((a - 0.5) * 2.6 + 0.5, 0, 1)


def hd_map(R1, keep1, L2, alpha2, ref, detail):
    """The 1x smooth map doubled, plus the sharp page's own lines where the
    1x analysis found a line. Outside the cloth the map carries the nearest
    cloth value, so the smooth outline never shows backdrop."""
    # The lines: the page against its own smooth level, both taken over
    # cloth only (a plain blur would pull the bright backdrop in and darken
    # everything near the outline).
    inside = (alpha2 > 0.9).astype(np.float32)
    d2 = gb(L2, 0.45) - gb(L2 * inside, 6.0 * K) / np.maximum(gb(inside, 6.0 * K), 1e-3)
    d2 = d2 * inside
    # The last pixels before the outline mix cloth and backdrop (dirt on
    # pale fabrics) and the doubled 1x rim steps along: the smooth light
    # from well inside is carried out to and past the edge, eased a touch
    # darker toward it so the leg still turns away; the lines fade out over
    # the last few pixels.
    dist = ndimage.distance_transform_edt(alpha2 > 0.9)
    S = up(R1)
    deep = dist > 18
    idx = ndimage.distance_transform_edt(~deep, return_distances=False, return_indices=True)
    carried = gb(S[idx[0], idx[1]], 3.0)
    t = np.clip((dist - 18) / 8.0, 0, 1)
    S = S * t + carried * (1 - t)
    S = S * (1 - 0.16 * np.clip(1 - dist / 14.0, 0, 1))
    k2 = np.clip(gb(up(keep1), 1.5), 0, 1) * np.clip((dist - 2) / 3.0, 0, 1)
    return S + d2 * k2 * detail / ref


def blobs(mask, lo, hi):
    """Centres and radii of the compact round blobs in a 1x mask."""
    lab, n = ndimage.label(mask)
    out = []
    for i, sl in enumerate(ndimage.find_objects(lab), 1):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if not (lo <= h <= hi and lo <= w <= hi and 0.6 < w / float(h) < 1.65): continue
        if (lab[sl] == i).sum() < 0.5 * h * w: continue
        out.append(((sl[1].start + sl[1].stop) / 2.0, (sl[0].start + sl[0].stop) / 2.0, max(h, w) / 2.0))
    return out


METAL_PAGES = {'f-adj-arrowbelt': (95, 195, False), 'f-adj-sidebuckle': (95, 195, False),
               'f-zip-inside': (1225, 1408, (172, 318)), 'f-zip-outside': (1225, 1408, (65, 422))}
BUTTON_PAGE, BUTTON_AT = 'f-tab-square', (218.4, 153.6, 10.9)


def true_cells(name, Lo, Lb, alpha_o2, rgb2):
    """The parts of a page that are not cloth and must keep their own look
    (Daniel: "Seems fabric overlay is on the button too", "Side buckle tabs
    you can't even tell what it is"): the buttons (dark discs the page
    added) and the metal buckles (bright). Each is cut from the sharp 2x
    page as it is, with a soft edge. Returns [(box1x, rgba2x, kind)]."""
    out = []
    if name == BUTTON_PAGE:
        # The one button every button spot shows: the square tab page's
        # four-hole button (the pages' own buttons differ from page to page;
        # one real button everywhere reads as one pair of trousers).
        cx, cy, r = BUTTON_AT
        x0, y0, x1, y1 = int(cx - r - 2), int(cy - r - 2), int(cx + r + 3), int(cy + r + 3)
        yy, xx = np.mgrid[y0 * K:y1 * K, x0 * K:x1 * K]
        a = np.clip((r * K - np.hypot(xx + 0.5 - cx * K, yy + 0.5 - cy * K)) / 1.4 + 0.5, 0, 1)
        out.append(([x0, y0, x1, y1], np.dstack([rgb2[y0 * K:y1 * K, x0 * K:x1 * K], a * 255]), 'b'))
    if name in METAL_PAGES:
        # Bright metal on the cloth: buckles at the hips, zippers at the hem.
        r0, r1, zip_ = METAL_PAGES[name]
        L2 = rgb2.mean(2)
        m = (gb(L2, 0.6) > (100 if zip_ else 112)) & (alpha_o2 > 0.5)
        m[:r0 * K] = False; m[r1 * K:] = False
        if not zip_: m[:, 150 * K:340 * K] = False
        else:
            # Only the two zipper lines (the hem's own outline is bright too).
            cols = np.zeros(m.shape[1], bool)
            for cx in zip_: cols[(cx - 13) * K:(cx + 13) * K] = True
            m &= cols[None, :]
            # One unbroken track: the dark gaps between the teeth belong to
            # the zipper too (bright teeth alone read as loose specks).
            m = ndimage.binary_closing(m, np.ones((11 * K, 2 * K), bool)) & (alpha_o2 > 0.5)
        lab, n = ndimage.label(grow(m, 4 if zip_ else 3))
        for i, sl in enumerate(ndimage.find_objects(lab), 1):
            if (m[sl] & (lab[sl] == i)).sum() < 60 or sl[0].stop - sl[0].start < 22 or sl[1].stop - sl[1].start < (9 if zip_ else 14): continue
            y0, y1 = max(0, sl[0].start - 4), sl[0].stop + 4
            x0, x1 = max(0, sl[1].start - 4), min(m.shape[1], sl[1].stop + 4)
            y0 -= y0 % K; x0 -= x0 % K; y1 += y1 % K; x1 += x1 % K
            a = np.clip(gb((m[y0:y1, x0:x1] & (lab[y0:y1, x0:x1] == i)).astype(np.float32), 0.9) * 2.2, 0, 1)
            out.append(([x0 // K, y0 // K, x1 // K, y1 // K], np.dstack([rgb2[y0:y1, x0:x1], a * 255]), 'm'))
    return out


def grow(mask, n):
    return f32(u8(mask.astype(np.float32)).filter(ImageFilter.MaxFilter(2 * n + 1))) > 0.5


def carry(R, valid):
    """R where valid; elsewhere R's own smooth run carried across (see
    make_folded_pieces.py)."""
    v = valid.astype(np.float32)
    out = None
    for s in (48, 24, 12, 6, 3):
        w = blur(v, s); est = blur(R * v, s) / np.maximum(w, 1e-4)
        if out is None: out = np.where(w > 1e-3, est, float(np.median(R[valid])))
        else:
            a = np.clip((w - 0.12) / 0.3, 0, 1)
            out = out * (1 - a) + est * a
    f = blur(v, 1.5); f = np.clip((f - 0.75) / 0.25, 0, 1)
    return out * (1 - f) + R * f


def rim_fix(R, alpha, sc=1):
    """Along the outline the photo's last pixels mix cloth and backdrop and
    read as dirt on pale fabrics: the cloth just inside is carried out to
    the edge, eased a little darker toward it."""
    rim = (alpha > 0.02) & grow(alpha < 0.99, 7 * sc)
    near = np.clip((1 - blur((alpha > 0.5).astype(np.float32), 3.5 * sc)) / 0.5, 0, 1)
    return np.where(rim, carry(R, ~grow(alpha < 0.99, 8 * sc)) * (1 - 0.12 * near), R)


def halves(R, A):
    """The two-half map image (uint8 RGBA): top = shadow, bottom = light."""
    hi = np.clip(R - 1, 0, None)
    hi = 0.7 * (1 - np.exp(-hi / 0.7))
    M1 = np.clip(R, 0, 1) * 255; M2 = np.clip(hi, 0, 1) * 255
    A8 = np.clip(A, 0, 1) * 255
    top = np.dstack([M1, M1, M1, A8]); bot = np.dstack([M2, M2, M2, A8])
    return np.concatenate([top, bot], 0).astype(np.uint8)


def save_map(name, R, A):
    Image.fromarray(halves(R, A), 'RGBA').save(os.path.join(ROOT, 'assets', name), quality=93, method=6, exact=True)
    if CHECK:
        v = np.dstack([np.clip(R, 0, 1.6) / 1.6 * 255] * 3) * A[..., None] + np.array([236, 228, 221]) * (1 - A[..., None])
        Image.fromarray(v.astype(np.uint8)).save(os.path.join(CHECK, name.replace('.webp', '.png')))


def normalize(Lo, Lb, alpha_b):
    """The option page's brightness matched to the base on cloth that did
    not change (ChatGPT edits drift a little page to page)."""
    d = np.abs(blur(Lo, 2) - blur(Lb, 2))
    stable = (alpha_b > 0.99) & (d < 6)
    if stable.sum() < 10000: stable = alpha_b > 0.99
    return Lo * float(np.median(Lb[stable]) / max(np.median(Lo[stable]), 1)), stable


def boxes_of(mask, pad=10, join=28, least=80):
    """Bounding boxes of the mask's connected clusters (joined when close),
    clipped to the frame."""
    H, W = mask.shape
    m = f32(u8(mask.astype(np.float32)).filter(ImageFilter.MaxFilter(2 * (join // 2) + 1))) > 0.5
    lab = np.zeros((H, W), np.int32)
    n = 0
    stack = []
    for (ys, xs) in [np.nonzero(m)]:
        order = np.argsort(ys * W + xs)
        pts = list(zip(ys[order], xs[order]))
    seen = m & False
    out = []
    import collections
    for y0, x0 in pts:
        if seen[y0, x0]: continue
        q = collections.deque([(y0, x0)]); seen[y0, x0] = True
        y1b = y0; y0b = y0; x0b = x0; x1b = x0; count = 0
        while q:
            y, x = q.popleft(); count += 1
            y0b = min(y0b, y); y1b = max(y1b, y); x0b = min(x0b, x); x1b = max(x1b, x)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                yy, xx = y + dy, x + dx
                if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True; q.append((yy, xx))
        if count >= least:
            out.append([max(0, x0b - pad), max(0, y0b - pad), min(W, x1b + 1 + pad), min(H, y1b + 1 + pad)])
    # Join overlapping boxes.
    done = False
    while not done:
        done = True
        for i in range(len(out)):
            for j in range(i + 1, len(out)):
                a, b = out[i], out[j]
                if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                    out[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    out.pop(j); done = False; break
            if not done: break
    return out


def feather_rect(h, w, n=8):
    fy = np.minimum(np.arange(h), np.arange(h)[::-1])[:, None]
    fx = np.minimum(np.arange(w), np.arange(w)[::-1])[None, :]
    return np.clip(np.minimum(fy, fx) / float(n), 0, 1)


def button_centre(Lo, Lb, box):
    """The darkest small disc the option added inside the box (a button), or
    None. Looks for a deep, compact drop against the base."""
    x0, y0, x1, y1 = box
    d = blur(Lb, 1.5)[y0:y1, x0:x1] - blur(Lo, 1.5)[y0:y1, x0:x1]
    if d.size == 0 or d.max() < 25: return None
    yy, xx = np.unravel_index(np.argmax(d), d.shape)
    m = d > d.max() * 0.5
    ys, xs = np.nonzero(m)
    keep = (np.abs(ys - yy) < 14) & (np.abs(xs - xx) < 14)
    if keep.sum() < 12: return None
    r = max(float(ys[keep].max() - ys[keep].min()), float(xs[keep].max() - xs[keep].min())) / 2
    if r < 3 or r > 13: return None
    return [round(x0 + float(xs[keep].mean()), 1), round(y0 + float(ys[keep].mean()), 1), round(r, 1)]


# The waistband's centre split, baked into the front photos (Daniel
# 2026-12-09/10: "This center line at the zipper needs to go ... The one on
# the waistband", "Not fixed at all"). The base band is clean, but the belt
# loop and side adjuster pages were drawn with a split, and their cells
# painted it back over the band. Heal the strip above the band's bottom
# seam (y 174-179): a cloned band patch from just left, detrended by row
# and laid over a linear ramp, keeps the grain. The fly line below the
# seam stays, and the real centred-closure page (f-band-centered) keeps
# its split. f-loops-x is left alone: its centre X loop sits on the strip,
# and its own band is clean.
HEAL_Y0, HEAL_Y1, HEAL_X0, HEAL_X1 = 94, 176, 236, 254
HEAL_PAGES = ('f-loops', 'f-adj-sidebuttons', 'f-adj-arrowbelt', 'f-adj-sidebuckle')


def heal_band(R, sc=1):
    y0, y1, x0, x1 = HEAL_Y0 * sc, HEAL_Y1 * sc, HEAL_X0 * sc, HEAL_X1 * sc
    w = x1 - x0
    t = np.linspace(0, 1, w)[None, :]
    ramp = R[y0:y1, x0 - 4 * sc:x0 - 4 * sc + 1] * (1 - t) + R[y0:y1, x1 + 3 * sc:x1 + 3 * sc + 1] * t
    clone = R[y0:y1, x0 - 4 * sc - w:x0 - 4 * sc]
    R = R.copy()
    R[y0:y1, x0:x1] = ramp + (clone - clone.mean(1, keepdims=True))
    return R


def build_view(base_name, pages, out_map, out_sheet, out_true):
    Lb = load(base_name)
    alpha_b = cloth_alpha(Lb)
    ref = float(np.median(Lb[alpha_b > 0.99]))
    # The 1x analysis (see shade_map) gives the smooth light and the line
    # mask; the saved 2x map takes its lines and outline from the sharp page.
    Rb0, keepb = shade_map(Lb, alpha_b, ref, clean=True, parts=True)
    Rb0 = rim_fix(Rb0, alpha_b)
    if base_name == 'f-base':
        Rb0 = heal_band(Rb0)
    rgb_b2 = load2(base_name)
    Lb2 = rgb_b2.mean(2)
    alpha_b2 = cloth_alpha2(Lb2)
    Rb2 = hd_map(Rb0, keepb, Lb2, alpha_b2, ref, 1.2)
    if base_name == 'f-base':
        Rb2 = heal_band(Rb2, K)
    save_map(out_map, Rb2, alpha_b2)
    H, W = Lb.shape
    cells = {}
    sheets = []
    trues = {}
    for name in pages:
        Lraw = load(name)
        alpha_o = cloth_alpha(Lraw)
        Lo, stable = normalize(Lraw, Lb, alpha_b)
        fac = float(np.median(Lo[stable]) / max(np.median(Lraw[stable]), 1))
        d = np.abs(blur(Lo, 1.2) - blur(Lb, 1.2))
        changed = ((d > 7.5) & ((alpha_b > 0.5) | (alpha_o > 0.5))) | (np.abs(alpha_o - alpha_b) > 0.25)
        # Lone specks (grain, JPEG noise) go; real edits are joined up.
        changed = f32(u8(changed.astype(np.float32)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(5))) > 0.5
        if name in HEAL_PAGES:
            changed[HEAL_Y0:HEAL_Y1 + 2, HEAL_X0 - 2:HEAL_X1 + 2] = False
        if name == 'f-loops':
            # Only the two loops themselves: this page's band also differs a
            # little between them, and that part of the patch wiped the
            # closure tab's edges painted before it.
            cols = np.zeros(W, bool); cols[131:158] = True; cols[339:367] = True
            changed &= cols[None, :]
        bx = [(b, False) for b in boxes_of(changed)]
        # A cuff or an ankle zipper changes the whole hem, most of it a few
        # grey levels: the mask catches pieces, so the cells are forced to
        # one box per leg, the full width of each leg, replaced whole.
        # The centred-closure band option IS the split the healed base no
        # longer has, and its page differs from the base by too little to
        # mask well: its band centre is taken whole, from its own photo.
        if name == 'f-band-centered':
            bx = [([196, 94, 294, 184], True)]
        if name.startswith('f-cuff') or name.startswith('f-zip'):
            if not bx:
                print('NOTE', name, 'matches its base (no cells)')
                continue
            ys0 = max(1150, int(min(b[0][1] for b in bx)) - 6)
            row = (alpha_b[1280:1370] > 0.5).mean(0) > 0.6
            runs = []
            on = False
            for xq in range(len(row)):
                if row[xq] and not on: runs.append([xq, xq]); on = True
                elif row[xq]: runs[-1][1] = xq
                else: on = False
            bot = int(np.nonzero(alpha_b.any(1))[0].max()) + 6
            bx = [([max(0, r[0] - 7), ys0, min(W, r[1] + 8), min(H, bot)], True) for r in runs if r[1] - r[0] > 40]
        if not bx:
            print('NOTE', name, 'matches its base (no cells)')
            continue
        Ro0, keepo = shade_map(Lo, alpha_o, ref, parts=True)
        Ro0 = rim_fix(Ro0, alpha_o)
        rgb_o2 = load2(name)
        alpha_o2 = cloth_alpha2(rgb_o2.mean(2))
        Ro2 = hd_map(Ro0, keepo, rgb_o2.mean(2) * fac, alpha_o2, ref, 1.25)
        if name in HEAL_PAGES:
            Ro2 = heal_band(Ro2, K)
        if name.startswith('f-adj'):
            # A strap end past the hip is in deep shadow on the photo (near
            # black): lifted to cloth in shade, so it reads as the strap.
            Ro2 = np.where(alpha_b2 < 0.5, np.maximum(Ro2, 0.62), Ro2)
            Ro2[120 * K:190 * K, 424 * K:] = np.maximum(Ro2[120 * K:190 * K, 424 * K:], 0.62)
        cl = []
        for b, whole in bx:
            x0, y0, x1, y1 = b
            # The patch covers only where the page really differs (grown and
            # feathered), so the untouched cloth inside the box never paints
            # a visible rectangle over the base; a forced hem box is taken
            # whole.
            if whole:
                m = feather_rect(y1 - y0, x1 - x0, 8)
            else:
                m = grow(changed[y0:y1, x0:x1], 5).astype(np.float32)
                m = np.clip(blur(m, 3.0) * 1.25, 0, 1) * feather_rect(y1 - y0, x1 - x0, 5)
            A = alpha_o2[y0 * K:y1 * K, x0 * K:x1 * K] * np.clip(up(m), 0, 1)
            cl.append((b, Ro2[y0 * K:y1 * K, x0 * K:x1 * K], A))
        cells[name] = cl
        sheets.append(name)
        tc = true_cells(name, Lo, Lb, alpha_o2, rgb_o2)
        if tc: trues[name] = tc
    # Pack: cells in rows (laid out in photo units, drawn at 2x).
    SW = 980
    x = y = rh = 0
    places = {}
    for name in sheets:
        for i, (b, R, A) in enumerate(cells[name]):
            h, w = R.shape[0] // K, R.shape[1] // K
            if x + w > SW: x = 0; y += rh; rh = 0
            places[(name, i)] = (x, y)
            x += w; rh = max(rh, h)
    SH = y + rh
    sheetR = np.zeros((SH * K, SW * K), np.float32)
    sheetA = np.zeros((SH * K, SW * K), np.float32)
    table = {}
    for name in sheets:
        entry = []
        for i, (b, R, A) in enumerate(cells[name]):
            h, w = R.shape
            px, py = places[(name, i)]
            sheetR[py * K:py * K + h, px * K:px * K + w] = R
            sheetA[py * K:py * K + h, px * K:px * K + w] = A
            entry.append({'s': [int(px), int(py), int(w // K), int(h // K)], 'd': [int(b[0]), int(b[1])]})
        table[name] = entry
    Image.fromarray(halves(sheetR, sheetA), 'RGBA').save(os.path.join(ROOT, 'assets', out_sheet), quality=93, method=6, exact=True)
    # The true-look parts (buttons, buckles): one small sheet, real pixels.
    TW = 256
    x = y = rh = 0
    tplaces = {}
    for name in trues:
        for i, (b, px, kind) in enumerate(trues[name]):
            h, w = px.shape[0] // K, px.shape[1] // K
            if x + w > TW: x = 0; y += rh; rh = 0
            tplaces[(name, i)] = (x, y)
            x += w; rh = max(rh, h)
    tsheet = np.zeros((max(1, y + rh) * K, TW * K, 4), np.uint8)
    ttable = {}
    for name in trues:
        entry = []
        for i, (b, px, kind) in enumerate(trues[name]):
            qx, qy = tplaces[(name, i)]
            tsheet[qy * K:qy * K + px.shape[0], qx * K:qx * K + px.shape[1]] = np.clip(px, 0, 255).astype(np.uint8)
            entry.append({'s': [int(qx), int(qy), int(px.shape[1] // K), int(px.shape[0] // K)], 'd': [int(b[0]), int(b[1])], 't': kind})
        ttable[name] = entry
    Image.fromarray(tsheet, 'RGBA').save(os.path.join(ROOT, 'assets', out_true), quality=95, method=6, exact=True)
    if CHECK:
        # Each option composited onto the base map, to judge against the photo.
        for name in sheets:
            Rv, Av = Rb2.copy(), alpha_b2.copy()
            for (b, R, A) in cells[name]:
                x0, y0 = b[0] * K, b[1] * K
                h, w = R.shape
                Rv[y0:y0 + h, x0:x0 + w] = Rv[y0:y0 + h, x0:x0 + w] * (1 - A) + R * A
                Av[y0:y0 + h, x0:x0 + w] = np.maximum(Av[y0:y0 + h, x0:x0 + w] * (1 - A) + A, 0)
            v = np.dstack([np.clip(Rv, 0, 1.6) / 1.6 * 255] * 3) * Av[..., None] + np.array([236, 228, 221]) * (1 - Av[..., None])
            Image.fromarray(v.astype(np.uint8)).save(os.path.join(CHECK, 'opt-' + name + '.png'))
    return table, ttable, (W, H), ref


# f-base is the untouched ChatGPT base (solid 4 cm band, no tab, no loops,
# slant pockets, plain hem; it came back as the "no belt loops" page).
# 'f-band-centered' is the "No Tab (Meets at Center)" page, whose band is
# split at the fly.
FRONT = ['f-band-centered', 'f-tallband', 'f-tab-round', 'f-tab-round-nobh', 'f-tab-longround', 'f-tab-arrow', 'f-tab-arrow-nobh',
         'f-tab-square', 'f-tab-square-nobh', 'f-tab-longsquare', 'f-adj-sidebuttons', 'f-adj-arrowbelt',
         'f-adj-sidebuckle', 'f-loops', 'f-loops-x', 'f-pleat-single', 'f-pleat-double', 'f-fpocket-besom',
         'f-fpocket-onseam', 'f-fpocket-moon', 'f-watch-rightsewn', 'f-watch-peach', 'f-watch-topright',
         'f-pickstitch', 'f-cuff-35', 'f-cuff-40', 'f-cuff-50', 'f-zip-inside', 'f-zip-outside']
BACK = ['b-bp-both-buttons', 'b-bp-leftbutton', 'b-bp-nobuttons', 'b-bp-right-button', 'b-bp-right-nobutton',
        'b-bp-rhombus', 'b-bp-peach']


def paste_diff(Lto, Lfrom, Lfrom_base, keep='all'):
    """Lto plus what Lfrom adds over its own base (feathered box around the
    strongest change)."""
    d = blur(Lfrom_base, 1.5) - blur(Lfrom, 1.5)
    ys, xs = np.nonzero(np.abs(d) > max(22, float(np.abs(d).max()) * 0.5))
    bx = [int(xs.min()) - 6, int(ys.min()) - 6, int(xs.max()) + 7, int(ys.max()) + 7]
    fade = feather_rect(bx[3] - bx[1], bx[2] - bx[0], 5)
    out = Lto.copy()
    out[bx[1]:bx[3], bx[0]:bx[2]] += (Lfrom - Lfrom_base)[bx[1]:bx[3], bx[0]:bx[2]] * fade
    return out, bx


def main():
    os.makedirs(CHECK, exist_ok=True) if CHECK else None
    # 'Round Shape 5cm' (rounded tab WITH its button, on the 4 cm band) has
    # no page of its own: ChatGPT's sets pair it only with the 5 cm band.
    # Built as the no-button rounded tab page plus the square tab page's
    # button (the two tabs end at the same spot by the fly).
    rt, bx = paste_diff(load('f-tab-round-nobh'), load('f-tab-square'), load('f-tab-square-nobh'))
    Image.fromarray(np.clip(rt, 0, 255).astype(np.uint8)).convert('RGB').save(
        os.path.join(SRC, 'f-tab-round.webp'), lossless=True, quality=100, method=4)
    print('f-tab-round: square page button box', bx)
    front = [n for n in FRONT if os.path.exists(os.path.join(SRC, n + '.webp'))]
    missing = [n for n in FRONT if n not in front]
    if missing: print('missing front pages:', missing)
    tf, bf, size_f, ref_f = build_view('f-base', front, 'pants-front-shade.webp', 'pants-front-options.webp', 'pants-front-true.webp')
    # The back's default (a button on BOTH pockets) is built from the
    # left-button page + its button lifted onto the right pocket.
    Lb6 = load('b-bp-leftbutton'); Lb7 = load('b-bp-nobuttons')
    d = blur(Lb7, 1.5) - blur(Lb6, 1.5)
    ys, xs = np.nonzero(d > max(22, d.max() * 0.5))
    bx = [xs.min() - 6, ys.min() - 6, xs.max() + 7, ys.max() + 7]
    patch = Lb6[bx[1]:bx[3], bx[0]:bx[2]]
    basep = Lb7[bx[1]:bx[3], bx[0]:bx[2]]
    # The pockets sit symmetric about the centre seam: mirror the button box.
    W = Lb6.shape[1]
    cx = W / 2.0
    mx0 = int(round(2 * cx - bx[2])); mx1 = mx0 + (bx[2] - bx[0])
    both = Lb6.copy()
    fade = feather_rect(bx[3] - bx[1], bx[2] - bx[0], 5)
    both[bx[1]:bx[3], mx0:mx1] = (both[bx[1]:bx[3], mx0:mx1] * (1 - fade)
                                  + (both[bx[1]:bx[3], mx0:mx1] + (patch - basep)[:, ::-1]) * fade)
    out = Image.fromarray(np.clip(both, 0, 255).astype(np.uint8)).convert('RGB')
    out.save(os.path.join(SRC, 'b-bp-both-buttons.webp'), lossless=True, quality=100, method=4)
    back = [n for n in BACK if os.path.exists(os.path.join(SRC, n + '.webp'))]
    tb, bb, size_b, ref_b = build_view('b-base', back, 'pants-back-shade.webp', 'pants-back-options.webp', 'pants-back-true.webp')
    print('PANTS STANDING size front', size_f, 'back', size_b, 'Lref front %.1f back %.1f' % (ref_f, ref_b))
    print('const PANTS_FV_CELLS = ' + json.dumps(tf) + ';')
    print('const PANTS_BV_CELLS = ' + json.dumps(tb) + ';')
    print('const PANTS_FV_TRUE = ' + json.dumps(bf) + ';')
    print('const PANTS_BV_TRUE = ' + json.dumps(bb) + ';')


main()
