"""Patterned linings: pictures that show the whole photographed piece.

The supplier books (Drive: "25A1 Premium Linings" and "2325 Stylish Addition")
print each lining through a small window; the photo behind it is wider. This
takes the whole photo (Daniel, 2026-12-28: "show as much lining as possible in
the option cards"):
  assets/lining-card-<code>.jpg   7:5 picture for the option card
  assets/lining-zoom-<code>.jpg   the whole photo, for the close-up
assets/lining-<code>.jpg (square, used to paint the suit drawing) is left alone.
Solids have no pattern to show and keep their one square picture.
Needs pymupdf and Pillow.
Usage: make_lining_cards.py [--only CODE,CODE] book1.pdf book2.pdf
"""
import os
import re
import sys

import pymupdf
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ASSETS = os.path.join(ROOT, "assets")
CODE = re.compile(r"J?FLL[\w-]+")
CARD = (560, 400)


def linings(path):
    """Yields (code, doc, xref) for every photo with a lining code under it."""
    doc = pymupdf.open(path)
    for page in doc:
        labels = [(m.group(0), w) for w in page.get_text("words") for m in [CODE.search(w[4])] if m]
        for info in page.get_image_info(xrefs=True):
            if min(info["width"], info["height"]) < 600 or max(info["width"], info["height"]) > 2200:
                continue
            if info["width"] > info["height"] * 1.7:  # full-width strip with a ruler drawn on it
                continue
            x0, y0, x1, y1 = info["bbox"]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            under = [(abs((w[0] + w[2]) / 2 - cx) * 2 + w[1] - cy, code) for code, w in labels if w[1] > cy]
            if under:
                yield min(under)[1], doc, info["xref"]


def photo(doc, xref):
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.Pixmap(doc, xref))
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def card(im):
    w, h = im.size
    cw, ch = min(w, h * 7 // 5), min(h, w * 5 // 7)
    left, top = (w - cw) // 2, (h - ch) // 2
    return im.crop((left, top, left + cw, top + ch)).resize(CARD, Image.LANCZOS)


def save(job):
    code, path, xref = job
    im = photo(pymupdf.open(path), xref)
    card(im).save(os.path.join(ASSETS, "lining-card-%s.jpg" % code), quality=80, optimize=True, progressive=True)
    if im.width > 1400:
        im = im.resize((1400, round(im.height * 1400 / im.width)), Image.LANCZOS)
    im.save(os.path.join(ASSETS, "lining-zoom-%s.jpg" % code), quality=78, optimize=True, progressive=True)
    return code


def main():
    args = sys.argv[1:]
    if args[0] == "--only":
        wanted = set(args[1].split(","))
        args = args[2:]
    else:  # every patterned lining on the site
        text = open(os.path.join(ROOT, "catalog.js"), encoding="utf-8").read()
        line = re.search(r"const LINING_PATTERN_TYPES = (\[.*\]);", text).group(1)
        import json
        wanted = {o["name"] for t in json.loads(line) if t["name"] != "Solid" for f in t["colorFamilies"] for o in f["options"]}
    jobs = {}
    for path in args:
        for code, _, xref in linings(path):
            if code in wanted:
                jobs.setdefault(code, (code, path, xref))
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor() as pool:
        done = set(pool.map(save, jobs.values(), chunksize=8))
    print("made", len(done), "missing", sorted(wanted - done))


if __name__ == "__main__":
    main()
