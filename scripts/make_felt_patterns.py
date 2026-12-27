"""Patterned under-collar felts: pictures that show the whole photographed piece.

The supplier book (Drive: 2325-STYLISH ADDITION.pdf, page 29) prints each felt
through a small window; the photo behind it is much bigger. This takes the whole
photo:
  assets/jacket-feltcolor-<code>.jpg   square tile, full height of the photo
  assets/jacket-feltzoom-<code>.jpg    the whole photo, for the close-up
  assets/felt-pattern-card.jpg         four felts, for the Pattern card
Needs pymupdf and Pillow. Usage: make_felt_patterns.py book.pdf
"""
import os
import sys

import pymupdf
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")
CARD = ["FLD-DPP-19", "FLD-DPP-14", "FLD-DPP-29", "FLD-DPP-6"]


def felts(path):
    doc = pymupdf.open(path)
    page = doc[28]
    labels = [w for w in page.get_text("words") if "FLD-" in w[4]]
    for info in page.get_image_info(xrefs=True):
        x0, y0, x1, y1 = info["bbox"]
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        # A felt's code is printed under it.
        label = min((w for w in labels if w[1] > cy),
                    key=lambda w: abs((w[0] + w[2]) / 2 - cx) * 2 + w[1] - cy)
        pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.Pixmap(doc, info["xref"]))
        yield label[4], Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def square(im, size):
    left = (im.width - im.height) // 2
    return im.crop((left, 0, left + im.height, im.height)).resize((size, size), Image.LANCZOS)


def main():
    photos = dict(felts(sys.argv[1]))
    assert len(photos) == 17, sorted(photos)
    for code, im in photos.items():
        name = code.lower() + ".jpg"
        square(im, 480).save(os.path.join(ASSETS, "jacket-feltcolor-" + name), quality=82, optimize=True, progressive=True)
        im.save(os.path.join(ASSETS, "jacket-feltzoom-" + name), quality=82, optimize=True, progressive=True)
    card = Image.new("RGB", (480, 480), "white")
    for i, code in enumerate(CARD):
        card.paste(square(photos[code], 239), (i % 2 * 241, i // 2 * 241))
    card.save(os.path.join(ASSETS, "felt-pattern-card.jpg"), quality=85, optimize=True, progressive=True)


main()
