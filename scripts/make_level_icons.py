"""The three jacket drawings on the "How much would you like to choose?" page.

Cut from Daniel's mock-up of 2026-12-28 (kept at
/mnt/project-files/previews/level-graphics/daniel-mockup.png). His lines are
kept as drawn: enlarged 3x, paper removed, outlines sharpened, pale seams and
stitching left pale. Needs Pillow and numpy. Run from the repo root:
    python3 scripts/make_level_icons.py /path/to/daniel-mockup.png
"""
import sys
import numpy as np
from PIL import Image

UP = 3
W, H, TOP = 324, 384, 81  # same box for all three, so they line up
CENTRE = {"minimal": 398.5, "basic": 977, "advanced": 1552.5}


def ramp(a, lo, hi):
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


mock = Image.open(sys.argv[1]).convert("L")
for name, cx in CENTRE.items():
    x = round(cx - W / 2)
    art = mock.crop((x, TOP, x + W, TOP + H)).resize((W * UP, H * UP), Image.LANCZOS)
    a = np.asarray(art).astype(float)
    paper = np.median(a)
    ink = np.clip((paper - a) / paper, 0, 1)
    pale = np.clip(ink * 1.25, 0, 1) * ramp(ink, .05, .11)  # drops paper grain
    ink = np.maximum(pale * (ink < .3) + pale * .9 * (ink >= .3), ramp(ink, .3, .62))
    # black lines on nothing: iPhones do not always blend white paper into the page
    out = np.zeros(ink.shape + (4,), np.uint8)
    out[..., 3] = np.round(ink * (255 - 24))
    Image.fromarray(out).save("assets/level-%s.webp" % name, lossless=True, method=6)
