"""Evening versions of the landing photos for the phones' dark mode (dark.css).

Winter is Daniel's own dark picture (2026-12-28) with the lettering painted out
(clean_dark.py in the project files, dark-mode/), so it is not made here.

The other seasonal photos, with the room lights turned down: the wall, table
top and floor go dark so the lettering reads light on dark, while the cloth
stack, flowers and brass keep most of their light, as if lit by a lamp.
Run from the repo root:  python3 scripts/make_home_dark.py
"""
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

for season in ("spring", "summer", "autumn"):
    im = np.asarray(Image.open(f"assets/home/home-{season}-tall.jpg").convert("RGB")).astype(float) / 255
    h, w, _ = im.shape
    lum = im @ [0.2126, 0.7152, 0.0722]
    sat = im.max(2) - im.min(2)
    yy, xx = np.mgrid[0:h, 0:w]
    y = yy / h

    # The cloth stack: traced once (the four photos share the same table), then
    # tightened to the cloth's own edge.
    outline = Image.new("L", (w, h))
    ImageDraw.Draw(outline).polygon([(p * w / 400, q * w / 400) for p, q in (
        (231, 412), (246, 404), (402, 377), (402, 624), (340, 614), (204, 594), (197, 588), (197, 556),
        (204, 551), (204, 512), (218, 506), (218, 466), (231, 460))], fill=1)
    outline = np.asarray(outline) > 0
    cloth = ((lum < 0.80) | (sat > 0.22)) & outline
    pad = np.pad(cloth, ((0, 0), (0, 40)), mode="edge")
    pad = nd.binary_fill_holes(nd.binary_closing(pad, iterations=7))
    stack = nd.binary_opening(pad, iterations=4)[:, :w]
    stack = nd.gaussian_filter(nd.binary_erosion(stack, iterations=1, border_value=1).astype(float), 1.3)

    # Branch, leaves and brass dish: whatever is coloured or darker than the wall on the left.
    wall = nd.gaussian_filter(lum, 26)
    left = (xx < w * 0.4) & (y > 0.24) & (y < 0.62)
    small = np.clip((sat - nd.median_filter(sat[::4, ::4], 41).repeat(4, 0).repeat(4, 1)[:h, :w] - 0.10) / 0.18, 0, 1) * left
    small = nd.gaussian_filter(np.maximum(small, np.clip((wall - lum - 0.05) / 0.2, 0, 1) * left * (y < 0.5)), 0.9)

    # Lamp light: soft pool around the table, dark above and below.
    pool = np.exp(-(((y - 0.60) / 0.105) ** 2))
    gain = 0.062 + 0.20 * pool
    gain = gain + (0.84 - gain) * stack
    gain = np.maximum(gain, gain + (0.62 - gain) * small)

    out = im ** 1.25 * gain[..., None] * np.array([1.0, 0.965, 0.93])
    out += np.array([14, 12.5, 11.5]) / 255 * (1 - stack[..., None])
    rng = np.random.default_rng(1)  # a breath of grain so the dark wall does not band
    out += rng.normal(0, 0.0035, (h, w, 1))
    Image.fromarray((out.clip(0, 1) * 255 + 0.5).astype("uint8")).save(
        f"assets/home/home-{season}-tall-dark.jpg", quality=86, optimize=True, progressive=True)

# The logo for the same dark page: cream words, soft gold S and needle, as in his picture.
im = np.asarray(Image.open("assets/logo-full-burgundy.png").convert("RGBA")).astype(float)
r, g, b = im[..., 0], im[..., 1], im[..., 2]
needle = np.clip((b - g) / 20, 0, 1)[..., None]                    # wine: more blue than green
gold = np.clip((r - b) / 40, 0, 1)[..., None] * (1 - needle)       # brown: far more red than blue
cream, warm, rose = np.array([250, 241, 224.0]), np.array([236, 200, 146.0]), np.array([250, 226, 186.0])
alpha = np.clip(im[..., 3] / np.percentile(im[..., 3][im[..., 3] > 100], 60) * 255, 0, 255)
rgb = cream * (1 - needle - gold) + warm * gold + rose * needle
Image.fromarray(np.dstack([rgb, alpha]).round().astype("uint8"), "RGBA").save("assets/logo-full-dark.png", optimize=True)
