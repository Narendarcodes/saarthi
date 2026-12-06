"""Synthetic PDFs built at test time. No NHAI data is used or committed."""
from pathlib import Path

import pymupdf


def make_pdf(path: Path) -> Path:
    doc = pymupdf.open()
    # p1: clean report page with a flattened-looking exponent drawn as a real superscript
    p = doc.new_page(width=595, height=842)
    p.insert_text((72, 72), "PAVEMENT DESIGN REPORT", fontsize=12)
    p.insert_text((72, 120), "NR = 2.5000 x 10", fontsize=11)
    p.insert_text((72 + pymupdf.get_text_length("NR = 2.5000 x 10", fontsize=11), 115), "-08", fontsize=7)
    p.insert_text((72, 160), "Design MSA 31.42 VDF 5.11 LDF 0.60", fontsize=11)
    # p2: hidden white text on a white page next to visible text
    p = doc.new_page(width=595, height=842)
    p.insert_text((72, 72), "PAVEMENT DESIGN REPORT", fontsize=12)
    p.insert_text((72, 200), "Nf = 12345678", fontsize=11)
    p.insert_text((72, 240), "9.8765E-07", fontsize=11, color=(1, 1, 1))
    # p3: junk layer, hundreds of stacked single characters
    p = doc.new_page(width=842, height=595)
    p.insert_text((40, 40), "CAMBER 2.5% CARRIAGEWAY SUBGRADE GSB", fontsize=10)
    for i in range(400):
        p.insert_text((400 + (i % 40) * 8, 60 + (i // 40) * 9), "|", fontsize=6)
    # p4: image-only page (a raster, no text)
    p = doc.new_page(width=595, height=842)
    pix = pymupdf.Pixmap(pymupdf.csGRAY, pymupdf.IRect(0, 0, 200, 200), False)
    pix.set_rect(pix.irect, (120,))
    p.insert_image(p.rect, pixmap=pix)
    doc.save(str(path))
    return path
