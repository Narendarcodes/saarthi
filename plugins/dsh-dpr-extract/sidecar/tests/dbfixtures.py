"""Synthetic documents for the database tests. No NHAI data and no standards text beyond the
evidence phrases already in the rule cards."""
import json
import textwrap
from pathlib import Path

import pymupdf

RULES = Path(__file__).resolve().parents[2] / "schemas" / "rules"


def _write(page, lines, y=60, size=10):
    for l in lines:
        page.insert_text((50, y), l, fontsize=size)
        y += 14
    return y


def make_dpr(path: Path, kind: str, vdf: dict, ldf: str, growth: dict, date: str, extra=()) -> Path:
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    lines = [f"{kind.upper()} REPORT", "PAVEMENT DESIGN REPORT" if kind == "pavement" else "TRAFFIC SURVEY AND ANALYSIS",
             f"Axle load survey date {date}", f"Lateral distribution factor {ldf}"]
    lines += [f"VDF {k} {v}" for k, v in vdf.items()] + [f"Growth rate {k} {v}" for k, v in growth.items()] + list(extra)
    lines += ["This chapter describes the traffic and the pavement design basis adopted for the project corridor."]
    _write(p, lines)
    doc.save(str(path))
    return path


def make_tcs(path: Path, rows) -> Path:
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    _write(p, ["SCHEDULE OF TYPICAL CROSS SECTIONS"] + [f"{r['sr']} {r['from']} {r['to']} {r['length']} {r['tcs_id']}" for r in rows])
    doc.save(str(path))
    return path


def make_structure_table(path: Path, kind: str, rows) -> Path:
    """A ruled structure-count table: kind 'dpr' (Table 9-9 caption, Structure | Total) or 'schedule'
    (para 1.1 summary caption, Name of the Structure | Total Numbers). rows = [(sr, type, count)]."""
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    cap = ("Table 9-9 Proposed improvement to structures along project road" if kind == "dpr"
           else "1.1 A summary of Culverts, Bridges and Structures shall be presented as follows:")
    p.insert_text((50, 60), cap, fontsize=10)
    hdr = ["Sr.", "Structure", "Total"] if kind == "dpr" else ["Sr. No.", "Name of the Structure", "Total Numbers"]
    xs, y, h = [60, 120, 300, 400], 80, 18
    for i, row in enumerate([hdr] + [[str(a), b, c] for a, b, c in rows]):
        for j, cell in enumerate(row):
            p.draw_rect(pymupdf.Rect(xs[j], y + i * h, xs[j + 1], y + (i + 1) * h), color=(0, 0, 0), width=0.8)
            p.insert_text((xs[j] + 3, y + i * h + 12), cell, fontsize=9)
    doc.save(str(path))
    return path


def make_standard(path: Path) -> Path:
    """A mini IRC:37-2018 look-alike carrying only the cards' own evidence phrases."""
    cards = {c["id"]: c for c in (json.loads(f.read_text()) for f in RULES.glob("*.json"))}
    ph = lambda i, k=None: cards[i]["evidence_phrases"] if k is None else [cards[i]["evidence_phrases"][k]]
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    _write(p, ["IRC:37-2018", "GUIDELINES FOR THE DESIGN OF FLEXIBLE PAVEMENTS", "(Fourth Revision)", "November 2018"])
    p = doc.new_page(width=595, height=842)
    body = ["IRC:37-2018", "1", "1. INTRODUCTION", "1.1", "Synthetic test document.", "2. SCOPE", "2.1"] + ph("T2P-08") + \
           ["3. DESIGN PRINCIPLES", "3.1", "Synthetic.", "4. TRAFFIC", "4.1", "General", "4.2", "Traffic Growth Rate", "4.2.1", "Synthetic.", "4.2.2"] + ph("T2P-10") + \
           ["4.3", "Design Period", "4.3.1"] + ph("T2P-11") + ["4.4", "Vehicle Damage Factor", "4.5", "Lateral Distribution", "4.5.1", "Lateral distribution",
           "4.5.1.1", "Single-lane roads", "Sum of both directions.", "4.5.1.2", "Intermediate lane roads"] + ph("T2P-09", 0) + \
           ["4.5.1.3", "Two-lane two-way roads"] + ph("T2P-09", 1) + ["4.5.1.4", "Four-lane single carriageway roads"] + ph("T2P-09", 2) + \
           ["4.5.1.5", "Dual carriageway roads"] + ph("T2P-09", 3) + ph("T2P-09", 4) + ["4.6", "Computation of Design Traffic", "4.6.1"] + ph("T2P-12", 0) + \
           ["A = P(1 + r)x", "(4.6)", "Table 4.9 Synthetic", "1.7", "5.0", "REFERENCES"]
    y = 40
    for l in body:
        for chunk in textwrap.wrap(l, 95) or [l]:
            if y > 800:
                p = doc.new_page(width=595, height=842)
                y = 40
            p.insert_text((40, y), chunk, fontsize=8)
            y += 11
    doc.save(str(path))
    return path
