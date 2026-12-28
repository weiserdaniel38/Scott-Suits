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
     (--back-only rebuilds only the back view's pictures)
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
BACK_ONLY = '--back-only' in sys.argv
_args = [a for a in sys.argv[1:] if not a.startswith('--')]
CHECK = _args[0] if _args else None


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


def hd_map(R1, keep1, L2, alpha2, ref, detail, fill=True, smooth=False):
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
    out = S + d2 * k2 * detail / ref
    # Every seam and edge drawn through at one depth (see line_fill).
    if fill: out = np.minimum(out, S - line_fill(L2, dist) * LINE_DEPTH)
    return (out, S) if smooth else out


LINE_DEPTH = 0.55


def ridge(L, s):
    """How strongly each pixel sits on a thin dark line of width ~s."""
    xx = ndimage.gaussian_filter(L, s, order=(0, 2))
    yy = ndimage.gaussian_filter(L, s, order=(2, 0))
    xy = ndimage.gaussian_filter(L, s, order=(1, 1))
    return np.maximum((xx + yy) / 2 + np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2), 0) * s * s


def line_fill(L2, dist, hi=10.0, lo=2.5, least=70, mean=4.5):
    """Daniel (2026-12-19): "make sure every single line is fully filled
    out, no blurs in the middle of lines". The photos' seams and tab edges
    fade in and out along their length, and the line mask of the 1x
    analysis drops their faint stretches. Here each thin dark line of the
    sharp page is followed as a whole (strong stretches carry their faint
    ones, loose specks and cloth texture are dropped) and returned as a
    0..1 line of even strength with the page's own shape and width."""
    r = np.maximum(ridge(L2, 1.3), ridge(L2, 2.0)) * np.clip((dist - 4) / 3.0, 0, 1)
    weak = ndimage.binary_closing(r > lo, np.ones((3, 3), bool))
    lab, n = ndimage.label(weak, np.ones((3, 3)))
    if not n: return np.zeros_like(r)
    mx = ndimage.maximum(r, lab, range(1, n + 1))
    mn = ndimage.mean(r, lab, range(1, n + 1))
    ok = np.zeros(n + 1, bool)
    for i, sl in enumerate(ndimage.find_objects(lab), 1):
        ok[i] = mx[i - 1] > hi and mn[i - 1] > mean and max(sl[0].stop - sl[0].start, sl[1].stop - sl[1].start) >= least
    prof = np.clip(r / np.maximum(gb(ndimage.maximum_filter(r, 7), 1.0), 1e-3), 0, 1) ** 1.5 * ok[lab]
    return gb(prof, 0.5)


# --- Traced lines (Daniel 2026-12-19: "make sure every single line is fully
# filled out, no blurs in the middle of lines, like the closure tabs") -------
# On the photos an edge is often only a soft highlight that fades along its
# length (a tab's outline, a curved pocket mouth), and the enlarger turns a
# soft pleat edge into a zigzag. Those options' lines are traced here once
# from his pictures (photo units, read off the 4x pages) and drawn through
# as one clean, even line; inside 'clear' the photo's own broken line detail
# is dropped (its smooth light stays), so nothing fuzzy shows beside them.
LINE_W = 2.7   # 2x pixels


TOP_X = [70, 85, 100, 115, 130, 145, 160, 175, 190, 205, 250, 280, 295, 310, 325, 340, 355, 370, 385, 400, 415, 430]
TOP_Y = [124.5, 123.5, 123.5, 124, 125, 126, 127, 127.5, 128, 129, 129, 129, 128.5, 128, 127, 126.5, 125.5, 125, 124, 123.5, 123.5, 126]
SEAM_X = [70, 100, 130, 160, 190, 220, 235, 250, 280, 310, 340, 370, 400, 430]
SEAM_Y = [169, 170, 171.5, 174.5, 176, 177.5, 178, 177.5, 176.5, 175, 173, 170.5, 169.5, 169]


def band_top(x):
    """The front waistband's top edge on the base photo (measured)."""
    return float(np.interp(x, TOP_X, TOP_Y))


def top_line(x0, x1, off):
    """The right half-band's top edge: `off` under the band top at the tab,
    easing up into the band's own edge at the hip."""
    return ('c', [(x, band_top(x) + off + (1.0 - off) * max(0.0, (x - 300) / (x1 - 300.0))) for x in np.linspace(x0, x1, 12)])


def seam_line(x0, x1):
    return ('seam', (x0, x1))


def follow_seam(L2, x0, x1):
    """The page's own waist seam between two x: at each step the darkest
    thin line near where the base has it, then smoothed."""
    r = ridge(L2, 1.6)
    xs = np.arange(x0, x1 + 0.01, 2.0)
    ys = []
    for x in xs:
        y0 = float(np.interp(x, SEAM_X, SEAM_Y))
        seg = r[int((y0 - 3.5) * K):int((y0 + 3.5) * K), int(x * K) - 1:int(x * K) + 2].mean(1)
        ys.append(y0 - 3.5 + seg.argmax() / float(K) if seg.max() > 2.5 else y0)
    ys = ndimage.gaussian_filter1d(ndimage.median_filter(np.array(ys), 5, mode='nearest'), 2.0, mode='nearest')
    return list(zip(xs.tolist(), ys.tolist()))


def tab(outline, top_off, hole=None, seam_to=None, clear_x0=None):
    """A closure tab: its outline from the top corner round to the fly, the
    right half-band's top edge running on to the hip, the seam running in
    under it, the fly's first stitch and the buttonhole."""
    x_top = outline[0][0]
    lines = [('c', outline), top_line(x_top, 428, top_off), ('p', [(249.5, 177), (249.5, 183)])]
    cx0 = clear_x0 if clear_x0 is not None else min(p[0] for p in outline) - 8
    if seam_to: lines.append(seam_line(cx0 - 6, seam_to))
    if hole: lines.append(('p', hole))
    lines.append(seam_line(250, 346))
    # (Left of the tab the photo leaves loose dashes under the band's top.)
    return {'clear': [[cx0, 125, 253, 182], [250, 125, 440, 140], [cx0 - 48, 126, cx0 + 4, 142], [249, 171, 346, 184]], 'lines': lines}


ROUND = [(211, 131.5), (203, 133.5), (197, 137.5), (193, 143.5), (191.5, 150), (193, 157.5), (197, 164.5),
         (203, 170), (211, 173.5), (222, 175.6), (235, 176.6), (249.5, 177)]
LONGROUND = [(200, 134.9), (190, 137.5), (181, 142.5), (175, 149.5), (172.5, 157), (174, 164.5), (179, 171),
             (187, 175.5), (198, 177.6), (212, 178), (235, 177.6), (249.5, 177)]
ARROW = [(214, 132.2), (181.5, 151.5), (213, 175.6), (219, 177), (249.5, 177.3)]
SQUARE = [(196, 132.6), (193, 133.6), (192.5, 137), (192.5, 171), (193.5, 175), (197, 176.4), (249.5, 177.3)]
LONGSQUARE = [(172, 131.2), (169.5, 132.2), (169, 136), (169, 172), (170, 175.5), (174, 176.6), (249.5, 177.3)]
TRACE = {
    'f-tab-round': tab(ROUND, 2.6, [(225, 152), (234, 152)], 222),
    'f-tab-round-nobh': tab(ROUND, 2.6, None, 222),
    'f-tab-longround': tab(LONGROUND, 5.9, [(207, 153), (222, 153)], 190),
    'f-tab-arrow': {**tab(ARROW, 3.2, [(230, 152), (237, 152)], 211), 'kind': 'p'},
    'f-tab-arrow-nobh': {**tab(ARROW, 3.2, None, 211), 'kind': 'p'},
    'f-tab-square': {**tab(SQUARE, 3.6, [(230, 153.6), (241, 153.6)], 193.5), 'kind': 'p'},
    'f-tab-square-nobh': {**tab(SQUARE, 3.6, None, 193.5), 'kind': 'p'},
    'f-tab-longsquare': {**tab(LONGSQUARE, 2.2, [(201, 152.8), (213, 152.8)], 170), 'kind': 'p'},
    'f-band-centered': {'clear': [[241, 131, 255, 176]], 'lines': [('p', [(247.5, 130.5), (247.5, 177)])]},
    # Curved (moon) pocket mouths, from the waist seam out to the side.
    'f-fpocket-moon': {'clear': [[44, 180, 122, 282], [370, 180, 450, 282]], 'lines': [
        ('c', [(114.5, 177), (112, 188), (108, 200), (102.5, 213), (96, 225), (88, 237), (79, 248), (68, 258), (57, 266), (45, 272.5), (36, 276)]),
        ('c', [(377.5, 177), (380, 188), (384, 200), (389, 212), (395, 224), (402, 236), (411, 247), (421, 257), (432, 265), (445, 272), (455, 276)])]},
    # Side seam pockets: the opening runs just inside the side seam.
    'f-fpocket-onseam': {'clear': [[40, 180, 92, 292], [398, 180, 455, 292]], 'lines': [
        ('c', [(72.5, 177), (66, 200), (59, 222), (52, 245), (46.5, 262)]),
        ('c', [(417.5, 177), (424, 200), (431, 222), (438, 245), (443.5, 262)])]},
    # Pleats: the fold as one clean line that fades out where the pleat
    # opens; the enlarger's zigzag along it is smoothed away ('soft').
    'f-pleat-single': {'soft': [[108, 182, 150, 378], [342, 182, 384, 378]], 'lines': [
        ('c', [(141, 178), (140, 205), (136, 230), (131, 255), (126, 280), (121, 300), (118, 330), (116.5, 352), (116, 372)], 'fade'),
        ('c', [(350, 178), (351, 205), (355, 230), (359, 255), (362, 280), (366, 300), (369, 330), (371, 352), (372, 372)], 'fade')]},
    'f-pleat-double': {'soft': [[88, 182, 152, 378], [342, 182, 412, 378]], 'lines': [
        ('c', [(141, 178), (142, 200), (141, 215), (139, 235), (137, 250), (134, 270), (132, 290), (130, 310), (128, 330), (127, 352)], 'fade'),
        ('c', [(110, 178), (107, 200), (102, 220), (99, 235), (97, 252)], 'fade'),
        ('c', [(351, 178), (351, 200), (352, 220), (354, 240), (356, 260), (359, 280), (362, 300), (364, 320), (366, 346)], 'fade'),
        ('c', [(384, 178), (387, 200), (390, 215), (394, 232), (398, 245), (401, 262)], 'fade')]},
    # Cuffs: the turn-up's top edge straight across each leg.
    'f-cuff-35': {'clear': [[56, 1303, 178, 1311], [308, 1303, 430, 1311]], 'lines': [('p', [(56, 1307), (178, 1307)]), ('p', [(308, 1306.5), (430, 1306.5)])]},
    'f-cuff-40': {'clear': [[56, 1281.5, 178, 1289.5], [308, 1281.5, 430, 1289.5]], 'lines': [('p', [(56, 1285.5), (178, 1285.5)]), ('p', [(308, 1285.5), (430, 1285.5)])]},
    'f-cuff-50': {'clear': [[56, 1274.5, 178, 1282.5], [308, 1274.5, 430, 1282.5]], 'lines': [('p', [(56, 1278.5), (178, 1278.5)]), ('p', [(308, 1278.5), (430, 1278.5)])]},
    # Watch pocket in the waistband: a narrow welt.
    'f-watch-topright': {'clear': [[66, 131, 132, 147]], 'lines': [
        ('p', [(73, 137.8), (126, 138.8), (126, 141.8), (73, 140.8), (73, 137.8)])]},
}

# Back pockets. A double besom is three lines closed at both ends; a flap is
# its top seam and its outline. The buttonhole is one short stitch line.
BESOM_L = [('c', [(66.5, 238), (80, 234.5), (100, 231), (120, 228.5), (140, 227.3), (160, 227), (180, 227.5), (191.5, 228.3)]),
           ('c', [(66, 243.5), (80, 241), (100, 237.5), (120, 235), (140, 233.5), (160, 233), (180, 233.5), (191.5, 234.3)]),
           ('c', [(65, 248.5), (80, 246.5), (100, 243.5), (120, 241.2), (140, 239.8), (160, 239.2), (180, 239.5), (191.5, 240)]),
           ('p', [(66.5, 238), (65, 248.5)]), ('p', [(191.5, 228.3), (191.5, 240)])]
BESOM_R = [('c', [(309.5, 228), (330, 227), (350, 227.3), (370, 229), (390, 231.5), (410, 235), (425, 238.5), (432, 240.5)]),
           ('c', [(309.5, 234), (330, 233), (350, 233.2), (370, 234.8), (390, 237.5), (410, 240.5), (433, 245.7)]),
           ('c', [(309.5, 240), (330, 239), (350, 239.5), (370, 241), (390, 243.5), (410, 246.5), (425, 249.5), (434, 251)]),
           ('p', [(309.5, 228), (309.5, 240)]), ('p', [(432, 240.5), (434, 251)])]
BESOM_L_CLEAR = [[58, 221, 198, 254]]
BESOM_R_CLEAR = [[303, 221, 440, 256]]
HOLE_L = [('p', [(119.5, 264.5), (118.8, 276)])]
TRACE.update({
    'b-bp-nobuttons': {'clear': BESOM_L_CLEAR + BESOM_R_CLEAR, 'lines': BESOM_L + BESOM_R},
    'b-bp-leftbutton': {'clear': BESOM_L_CLEAR + BESOM_R_CLEAR + [[106, 244, 134, 280]], 'lines': BESOM_L + BESOM_R + HOLE_L},
    'b-bp-both-buttons': {'clear': BESOM_L_CLEAR + BESOM_R_CLEAR + [[106, 244, 134, 280], [355, 244, 383, 280]],
                          'lines': BESOM_L + BESOM_R + HOLE_L + [('p', [(369.5, 264.5), (370.2, 276)])]},
    'b-bp-right-button': {'clear': BESOM_R_CLEAR + [[367, 245, 395, 281]], 'lines': BESOM_R + [('p', [(381, 265.5), (381.5, 277)])]},
    'b-bp-right-nobutton': {'clear': BESOM_R_CLEAR, 'lines': BESOM_R},
    'b-bp-rhombus': {'clear': [[56, 219, 203, 275], [294, 219, 438, 275]], 'lines': [
        ('p', [(67, 226.5), (100, 225.2), (140, 224.6), (180, 224.3), (197.5, 224.2)]),
        ('p', [(67, 226.5), (62, 246), (119, 269.8), (190.5, 248), (197.5, 224.2)]),
        ('p', [(120, 236), (120, 244)]),
        ('p', [(299.5, 224.5), (340, 224.3), (380, 225.2), (430, 227.8)]),
        ('p', [(299.5, 224.5), (305, 246.5), (376, 269.8), (432, 247), (430, 227.8)]),
        ('p', [(375.5, 236), (375.5, 243.5)])]},
    'b-bp-peach': {'clear': [[56, 220, 203, 271], [294, 219, 438, 271]], 'lines': [
        ('p', [(68, 228.5), (110, 227.2), (150, 226.5), (198, 226)]),
        ('c', [(68, 228.5), (63.5, 243), (66, 252), (75, 258), (90, 262), (120, 265), (150, 264), (175, 259.5), (190, 251), (196, 240), (198, 226)]),
        ('p', [(121, 232), (121, 241)]),
        ('p', [(299, 225), (340, 224.8), (380, 225.6), (430, 227.5)]),
        ('c', [(299, 225), (301, 240), (306, 250), (318, 257.5), (340, 262), (370, 264), (400, 262.5), (420, 257), (430, 249), (433, 240), (430, 227.5)]),
        ('p', [(375, 232), (375, 240)])]},
})

# Side adjusters: the strap or tab outline (the buckle itself is real metal
# from the photo, see true_cells).
TRACE.update({
    'f-adj-arrowbelt': {'clear': [[50, 129, 130, 165], [344, 130, 440, 166]], 'lines': [
        ('p', [(88, 139.5), (118, 139.5), (125, 149.8), (118, 160.5), (88, 160.2)]),
        ('p', [(73, 134), (56.5, 144.5), (60.5, 157), (73, 157.5)]),
        ('p', [(402, 139.5), (372, 139.5), (365, 150), (372, 160.6), (402, 161)]),
        ('p', [(419, 135), (434, 145), (430, 157), (419, 158)])]},
    'f-adj-sidebuckle': {'clear': [[58, 134, 102, 164], [388, 133, 432, 165]], 'lines': [
        ('p', [(62, 139.5), (89, 143), (96.5, 150), (89, 157.5), (62, 160)]),
        ('p', [(428, 137.5), (401, 141.5), (392.5, 150), (401, 158.5), (428, 161)])]},
    'f-adj-sidebuttons': {'clear': [[60, 127, 108, 167.5], [383, 127, 432, 167.5]], 'lines': [
        ('p', [(64, 131), (94, 131), (103, 148.5), (92.5, 165.5), (63, 166.5)]),
        ('p', [(428, 131), (398, 131.5), (387, 149), (399, 166), (428, 167.5)])]},
})


# The base photos' own centre lines (Daniel 2026-12-19: "Fix crotch blurred
# lines"): the front seam dissolves into the crotch shadow below the fly and
# the back seat seam fades out halfway down. Both are drawn through to the
# crotch, with the fly's J stitch; loose fold marks beside the inseam go.
BASE_TRACE = {
    'f-base': {'clear': [[241, 183, 256, 446], [256, 184, 297, 363], [224, 468, 246, 640], [250, 468, 294, 640]], 'lines': [
        ('c', [(248.6, 184), (248.5, 220), (248.4, 260), (248.3, 300), (248.2, 345), (247.4, 372), (246.3, 400), (245.4, 425), (245, 441)]),
        ('c', [(289.5, 188), (290.5, 230), (291, 290), (290, 315), (287, 330), (281, 342), (272, 350), (260, 355.5), (248.5, 358)])]},
    'b-base': {'clear': [[243, 156, 258, 452]], 'lines': [
        ('c', [(250.4, 157), (250.6, 200), (250.6, 250), (250.5, 330), (250.2, 390), (249.5, 425), (248.3, 449)])]},
}



def curve(pts, kind):
    """Dense points along a stroke: 'c' a smooth curve through the points,
    'p' straight runs with barely rounded corners."""
    P = np.array(pts, np.float32)
    if len(P) < 3 or kind == 'p':
        out = [P[0]]
        for a, b in zip(P[:-1], P[1:]):
            n = max(2, int(np.hypot(*(b - a)) * 4))
            out += [a + (b - a) * t for t in np.linspace(0, 1, n)[1:]]
        D = np.array(out)
        if len(P) > 2:
            S = np.stack([ndimage.gaussian_filter1d(D[:, k], 2.5, mode='nearest') for k in (0, 1)], 1)
            w = np.clip(np.minimum(np.arange(len(D)), np.arange(len(D))[::-1]) / 10.0, 0, 1)[:, None]
            D = D * (1 - w) + S * w
        return D
    Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(1, len(Q) - 2):
        p0, p1, p2, p3 = Q[i - 1], Q[i], Q[i + 1], Q[i + 2]
        for t in np.linspace(0, 1, 14, endpoint=False):
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(Q[-2])
    return np.array(out)


def crotch_lift(R, back):
    """The photo's crotch shadow is a wide soft smudge (a grey blot on pale
    cloth): eased to under half, so the seam reads as a line in light shade."""
    h, w = R.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / K
    cx, cy, rx, ry = (249, 405, 95, 135) if back else (245, 430, 80, 115)
    m = np.clip(1.25 - np.hypot((xx - cx) / rx, (yy - cy) / ry), 0, 1)
    m = np.clip(m * 2.0, 0, 1) * 0.55
    return np.where(R < 1, R + (1 - R) * m, R)


def trace_layer(name, L2, table=None):
    """(lines 0..1, clear 0..1, soft 0..1) at 2x for a traced page, else None."""
    t = (table or TRACE).get(name)
    if not t: return None
    ss = 3
    shape2 = L2.shape
    im = Image.new('L', (shape2[1] * ss, shape2[0] * ss), 0)
    d = ImageDraw.Draw(im)
    w = int(round(LINE_W * ss))
    r = LINE_W * ss / 2.0
    for n, line in enumerate(t['lines']):
        kind, pts = line[0], line[1]
        if kind == 'c' and t.get('kind') == 'p' and n == 0: kind = 'p'
        if kind == 'seam':
            fs = follow_seam(L2, *pts)
            kind, pts = 'c', fs[:-1:4] + [fs[-1]]
        D = curve(pts, kind) * K * ss
        if len(line) > 2:
            # Fades out over its last half.
            for q in range(0, len(D) - 1):
                f = min(1.0, 2.0 * (1 - q / float(len(D) - 1)))
                d.line([tuple(D[q]), tuple(D[q + 1])], fill=int(255 * f), width=w)
        else:
            d.line([tuple(q) for q in D], fill=255, width=w, joint='curve')
            for q in (D[0], D[-1]): d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=255)
    lines = np.asarray(im.resize((shape2[1], shape2[0]), Image.LANCZOS)).astype(np.float32) / 255
    out = [lines]
    for key in ('clear', 'soft'):
        m = np.zeros(shape2, np.float32)
        for x0, y0, x1, y1 in t.get(key, []):
            m[int(y0 * K):int(y1 * K), int(x0 * K):int(x1 * K)] = 1
        out.append(np.clip(gb(m, 3.0), 0, 1))
    return out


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
            # Metal reads by its glints: the cut is sharpened a little.
            px = Image.fromarray(np.clip(rgb2[y0:y1, x0:x1], 0, 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(1.6, 140, 2))
            out.append(([x0 // K, y0 // K, x1 // K, y1 // K], np.dstack([np.asarray(px).astype(np.float32), a * 255]), 'm'))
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


# The back waistband (Daniel 2026-12-28, back view: "this doesnt look real or
# natural at all"). His back page draws it as a flat lid: a domed, notched top
# edge over a dead straight seam, so the band thins out toward the hips. It is
# built here instead: one even band that wraps the waist (top edge and seam
# bend together), rounded light, a sewn seam with its shadow, two back darts
# (at his page's own marks) and smooth hips. Same numbers as pantsBandTop /
# pantsSeamY in jacket-studio.js.
BW_CX, BW_HALF = 250.4, 187.0


def back_top(x):
    return 117.0 + 8.0 * ((x - BW_CX) / BW_HALF) ** 2


def back_seam(x):
    return 157.0 + 9.0 * ((x - BW_CX) / BW_HALF) ** 2


def back_waist(R, A):
    h, w = R.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / K
    # Hips: each side's outline as one smooth line, carried up to the band.
    y0, y1 = 140 * K, 400 * K
    rows = np.arange(y0, y1)
    xl = np.array([np.interp(0.5, A[r, :w // 2][:-1][np.argmax(A[r] > 0.5) - 1:np.argmax(A[r] > 0.5) + 1], [0, 1]) + np.argmax(A[r] > 0.5) - 1 for r in rows])
    Af = A[:, ::-1]
    xr = np.array([np.interp(0.5, Af[r][np.argmax(Af[r] > 0.5) - 1:np.argmax(Af[r] > 0.5) + 1], [0, 1]) + np.argmax(Af[r] > 0.5) - 1 for r in rows])
    xr = w - 1 - xr
    t = (rows - y0) / float(y1 - y0)
    side = []
    for e in (xl, xr):
        fit = np.polyval(np.polyfit(t, e, 5), t)
        m = np.clip((t - 0.7) / 0.25, 0, 1)
        e2 = fit * (1 - m) + e * m
        full = np.concatenate([e2[0] - (e2[24] - e2[0]) / 24.0 * np.arange(y0, 0, -1), e2])
        side.append(full)
    L, Rr = side[0][:, None], side[1][:, None]
    X = np.arange(w)[None, :].astype(np.float32)
    A2 = A.copy()
    inside = np.minimum(np.clip(X - L + 0.5, 0, 1), np.clip(Rr - X + 0.5, 0, 1))
    # Top edge, its two corners barely rounded.
    dtop = (yy[:y1] - back_top(xx[:y1])) * K
    dside = np.minimum(X - L, Rr - X)
    rad = 5.0
    corner = rad - np.hypot(np.minimum(dtop - rad, 0), np.minimum(dside - rad, 0))
    A2[:y1] = np.where((dtop < rad) & (dside < rad), np.clip(corner + 0.5, 0, 1), np.minimum(inside, np.clip(dtop + 0.5, 0, 1)))
    # Cloth light above the pockets: the seat's own light carried up.
    row = np.median(R[188 * K:200 * K], axis=0)
    u = (np.arange(w) / float(K) - BW_CX) / BW_HALF
    good = np.abs(u) < 0.9
    good &= np.abs(np.arange(w) / float(K) - BW_CX) > 6
    row = np.interp(np.arange(w), np.nonzero(good)[0], row[good])
    row = ndimage.gaussian_filter1d(row, 22 * K, mode='nearest')
    # Toward the hips the waist turns away; that shade is gone by the pockets.
    turn = 0.16 * np.clip((np.abs(u) - 0.70) / 0.32, 0, 1)[None, :] ** 2
    S = (row[None, :] * (1 - turn * np.clip((205 - yy) / 45.0, 0, 1))).astype(np.float32)
    top, seam = back_top(xx), back_seam(xx)
    v = (yy - top) / (seam - top)
    band = v < 1
    rng = np.random.RandomState(7)
    wob = ndimage.gaussian_filter1d(rng.randn(w), 9 * K); wob /= np.abs(wob).max()
    puck = ndimage.gaussian_filter1d(rng.randn(w), 2.2 * K); puck /= np.abs(puck).max()
    ds = yy - seam
    # The band: rolled at the top, full in the middle, tucked into the seam.
    b = 1 + 0.055 * np.exp(-((v - 0.20) / 0.16) ** 2) - 0.05 * np.clip((v - 0.45) / 0.55, 0, 1) ** 2
    b = b - 0.20 * np.exp(-np.clip(yy - top, 0, None) / 1.1)
    b = b + 0.012 * wob[None, :] - 0.13 * np.exp(np.minimum(ds, 0) / 2.4)
    # Below: the band's shadow falls on the seat, with the seam's faint pull.
    c = 1 - (0.20 + 0.05 * puck[None, :]) * np.exp(-np.clip(ds, 0, None) / 3.6) - 0.05 * np.exp(-np.clip(ds, 0, None) / 14.0)
    new = S * np.where(band, b, c)
    # Darts: a fine line that dies out, the cloth lifting beside it.
    for (ax, ay), (bx, by) in (((136, 0), (125.5, 214)), ((365, 0), (375.5, 214))):
        ay = float(back_seam(np.float32(ax)))
        q = np.clip((yy - ay) / (by - ay), 0, 1)
        off = xx - (ax + (bx - ax) * q)
        on = (yy > ay) * (1 - q) ** 0.8
        new = new * (1 + on * (0.045 * np.exp(-((np.abs(off) - 3.0) / 2.2) ** 2) - 0.34 * np.exp(-(off / 0.62) ** 2) - 0.06 * np.exp(-(off / 5.0) ** 2)))
    # The seam itself and the seat seam.
    new = new * (1 - 0.50 * np.exp(-(ds / 0.62) ** 2))
    cx = xx - 250.5
    new = new * np.where(ds > 0, 1 - 0.46 * np.exp(-(cx / 0.62) ** 2) - 0.06 * np.exp(-(cx / 4.0) ** 2) + 0.03 * np.exp(-((np.abs(cx) - 4.5) / 2.5) ** 2), 1)
    # (Later over the pockets, where his page has stray fold specks.)
    mid = np.clip((0.86 - np.abs(xx - BW_CX) / BW_HALF) / 0.12, 0, 1)
    m = np.clip((yy - 190 - 32 * mid) / (30.0 - 8 * mid), 0, 1); m = m * m * (3 - 2 * m)
    return new * (1 - m) + R * m, A2


def fold_clear(b, shape):
    """0 over the stray fold specks above the back pockets (the darts are
    drawn on the base map), 1 elsewhere."""
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32) / K
    yy += b[1]; xx += b[0]
    m = np.ones(shape, np.float32)
    for c in (124, 166, 333, 375):
        m[(np.abs(xx - c) < 9) & (yy < 222)] = 0
    return np.minimum(m, gb(m, 1.5))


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
    Rb2, Sb2 = hd_map(Rb0, keepb, Lb2, alpha_b2, ref, 1.2, smooth=True)
    back = base_name.startswith('b-')
    Rb2, Sb2 = crotch_lift(Rb2, back), crotch_lift(Sb2, back)
    bt = trace_layer(base_name, Lb2, BASE_TRACE)
    if bt:
        Rb2 = Rb2 * (1 - bt[1]) + Sb2 * bt[1]
        Rb2 = np.minimum(Rb2, Sb2 * (1 - LINE_DEPTH * bt[0]))
    if base_name == 'f-base':
        Rb2 = heal_band(Rb2, K)
    if back:
        save_map(out_map, *back_waist(Rb2, alpha_b2))
    else:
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
        # (Pick stitches are pale dashes; the dark gaps between them are not lines.)
        Ro2, So2 = hd_map(Ro0, keepo, rgb_o2.mean(2) * fac, alpha_o2, ref, 1.25, fill=name != 'f-pickstitch', smooth=True)
        Ro2, So2 = crotch_lift(Ro2, back), crotch_lift(So2, back)
        if bt:
            # The same clean centre lines on every page, so a patch that
            # reaches the middle never paints the photo's faded seam back.
            Ro2 = Ro2 * (1 - bt[1]) + So2 * bt[1]
            Ro2 = np.minimum(Ro2, So2 * (1 - LINE_DEPTH * bt[0]))
        tr = trace_layer(name, rgb_o2.mean(2))
        if tr:
            # The traced lines over the page's smooth light (see TRACE).
            Ro2 = Ro2 * (1 - tr[1]) + So2 * tr[1]
            Ro2 = Ro2 * (1 - tr[2]) + ndimage.gaussian_filter(Ro2, (9, 1.2), mode='nearest') * tr[2]
            Ro2 = np.minimum(Ro2, So2 * (1 - LINE_DEPTH * tr[0]))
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
        if tr:
            # One more patch: wherever a traced line or its cleared ground is.
            tm = np.maximum(np.maximum(tr[1], tr[2]), np.clip(gb(tr[0], 2.0) * 6, 0, 1))
            ys, xs = np.nonzero(tm > 0.02)
            x0, y0, x1, y1 = xs.min() // K, ys.min() // K, xs.max() // K + 1, ys.max() // K + 1
            cl.append(([int(x0), int(y0), int(x1), int(y1)], Ro2[y0 * K:y1 * K, x0 * K:x1 * K],
                       alpha_o2[y0 * K:y1 * K, x0 * K:x1 * K] * tm[y0 * K:y1 * K, x0 * K:x1 * K]))
        if back: cl = [(b, R, A * fold_clear(b, A.shape)) for b, R, A in cl]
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
    if not BACK_ONLY: front_view()
    back_view()


def front_view():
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
    print('PANTS STANDING size front', size_f, 'Lref %.1f' % ref_f)
    print('const PANTS_FV_CELLS = ' + json.dumps(tf) + ';')
    print('const PANTS_FV_TRUE = ' + json.dumps(bf) + ';')


def back_view():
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
    print('PANTS STANDING size back', size_b, 'Lref %.1f' % ref_b)
    print('const PANTS_BV_CELLS = ' + json.dumps(tb) + ';')
    print('const PANTS_BV_TRUE = ' + json.dumps(bb) + ';')


if __name__ == '__main__':
    main()
