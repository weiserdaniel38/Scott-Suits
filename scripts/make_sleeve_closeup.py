"""The sleeve close-up of the full preview (jacket-studio.js drawSleeve).

Daniel (2026-12-31, "i want the front view of the sleeve") had two pictures
made: a sleeve seen from its button side with four buttons, and the same one
without (assets/reference/jacket-sleeve-buttons.webp, -plain.webp).

- assets/suit-sleeve-shade.webp: the plain one's light and shadow, in the
  jacket maps' layout (top half shadow with the cloth's outline as alpha,
  bottom half highlights). The picture's own herringbone is averaged away, so
  only the customer's fabric shows; the cuff's overlapping edge is kept.
- assets/suit-sleeve-hole.webp: one stitched buttonhole lifted from the other
  picture, gray on see-through; the page tints it to the thread color.

Run from the repo root: python3 scripts/make_sleeve_closeup.py"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np


def gray(n):
    return np.asarray(Image.open('assets/reference/jacket-sleeve-%s.webp' % n).convert('RGB')).astype(np.float32).mean(2)


def blur(a, sx, sy):
    for ax, s in ((1, sx), (0, sy)):
        if s <= 0: continue
        n = int(np.ceil(3 * s)); k = np.exp(-0.5 * (np.arange(-n, n + 1) / s) ** 2); k /= k.sum()
        pad = [(0, 0), (0, 0)]; pad[ax] = (n, n)
        q = np.pad(a, pad, mode='edge'); m = a.shape[ax]
        a = sum(k[i] * np.take(q, np.arange(i, i + m), axis=ax) for i in range(2 * n + 1)).astype(np.float32)
    return a


L = gray('plain'); H, W = L.shape
alpha = np.clip((170 - blur(L, 0.6, 0.6)) / 60, 0, 1)
bg = Image.fromarray(((alpha < 0.5) * 255).astype(np.uint8)).copy()
for s in ((3, H - 4), (W - 4, H - 4), (3, 3), (W - 4, 3)):
    if bg.getpixel(s) == 255: ImageDraw.floodfill(bg, s, 128)
alpha = np.where((np.asarray(bg) != 128) & (alpha < 0.5), 1, alpha)
solid = (alpha > 0.98).astype(np.float32)
# (Pull in from the outline, whose pixels are mixed with the white around.)
solid = np.asarray(Image.fromarray((solid * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5))).astype(np.float32) / 255
part = lambda sx, sy: blur(L * solid, sx, sy) / np.maximum(blur(solid, sx, sy), 1e-3)
smooth = part(42, 60)
# The cuff's front edge: a thin dark line from top to bottom. Averaged along
# its run the herringbone goes and the line stays.
line = part(0.7, 22); wide = part(9, 22)
d = np.minimum(line - wide, 0)
yy, xx = np.mgrid[0:H, 0:W]
sx = np.array([np.argmin(line[y, 880:960]) + 880 for y in range(0, 1300)]); print('edge x', sx[::130])
fit = np.poly1d(np.polyfit(np.arange(1300), sx, 3)); ex = fit(np.minimum(yy, 1299))
near = np.exp(-0.5 * ((xx - ex) / 5) ** 2)
ref = float(np.median(smooth[solid > 0]))
# The picture is lit almost flat, so the sleeve's roundness is brought out: it
# falls into shade toward both sides, and a little above the folded hem.
xs = np.where(alpha > 0.5, xx, np.nan)
lf, rt = np.nanmin(xs[:1330], 1), np.nanmax(xs[:1330], 1)
row = np.minimum(np.arange(H), 1300)
lf, rt = blur(lf[row][:, None].astype(np.float32), 0, 12), blur(rt[row][:, None].astype(np.float32), 0, 12)
side = 0.24 * np.exp(-np.maximum(xx - lf, 0) / 60) + 0.26 * np.exp(-np.maximum(rt - xx, 0) / 42)
under = 0.10 * np.exp(-np.maximum(xx - ex, 0) / 14) * (xx > ex)      # the top edge's shadow on the cuff under it
glow = 0.10 * np.exp(-0.5 * ((xx - (lf + (rt - lf) * 0.36)) / 150) ** 2)
hem = 0.07 * np.exp(-np.maximum(1338 - yy, 0) / 10)
r = 1 + (smooth / ref - 1) * 1.2 + glow - side - under - hem + d / ref * near * 2.0
print('ref', ref, 'r', np.percentile(r[solid > 0], [1, 25, 50, 75, 99]))
hi = np.clip(r - 1, 0, 1); lo = np.clip(r, 0, 1); A = alpha * 255
top = np.dstack([lo * 255] * 3 + [A]); bot = np.dstack([hi * 255] * 3 + [A])
Image.fromarray(np.concatenate([top, bot]).astype(np.uint8), 'RGBA').save('assets/suit-sleeve-shade.webp', quality=92, method=6)

# ---- The buttonhole ----
B = gray('buttons'); x0, y0, x1, y1 = 650, 599, 758, 642
c = B[y0:y1, x0:x1]
# (Longer than the part that shows beside the button: more of the same stitches.)
c = np.concatenate([c, c[:, 60:108]], 1); hh, ww = c.shape
# Its outline: the bar at the far end and the two stitched rows.
m = Image.new('L', (ww * 4, hh * 4), 0); dr = ImageDraw.Draw(m)
dr.rounded_rectangle([5 * 4, 4 * 4, 16 * 4, 37 * 4], 10, fill=255)
dr.rectangle([12 * 4, 6 * 4, ww * 4, 34 * 4], fill=255)
m = np.asarray(m.resize((ww, hh), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.1))).astype(np.float32)
v = np.clip(128 + (c - 62) * 2.6, 0, 255)
im = Image.fromarray(np.dstack([v, v, v, m]).astype(np.uint8), 'RGBA')
print('hole', im.size, 'median', np.median(v[m > 200]))
im.save('assets/suit-sleeve-hole.webp', quality=94, method=6)
