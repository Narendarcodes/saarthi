"""M2: rule-based page classifier and engine router (design doc section 6.2).

Input: an M1 ``PageLayer`` with its health record. The router only reads the
text layer, the health flags and the page aspect. It never reads file names
or the benchmark's labels.

Classes: traffic, pavement, formula, tcs_schedule, tcs_drawing, plan_profile,
schedule_bc, scanned, other.

These rules were tuned on the 20-page NH-753B sample, so they are a starting
point rather than a validated classifier. The design calls for a light
classifier once labelled pages exist.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

from .normalize import norm_number
from .textlayer import PageLayer

# Engines (ARCHITECTURE rev 5.1): text-layer (PyMuPDF), xiaomi-region / xiaomi-page (Xiaomi OCR-0),
# granite-2b (IBM Granite Docling 2B), pdfplumber-geom (table geometry check only), human.
# The two Phase A OCR engines were removed in rev 5; formula pages (F10) and scanned pages wait on
# the A4b Xiaomi benchmark before these routes count as accepted.
ENGINES = ("text-layer", "xiaomi-region", "xiaomi-page", "granite-2b", "pdfplumber-geom", "human")
ROUTES = {
    # class: (primary, fallback, always_human_review)
    "traffic": ("xiaomi-region", "granite-2b", False),
    "pavement": ("xiaomi-region", "granite-2b", False),
    "tcs_schedule": ("xiaomi-region", "granite-2b", False),
    "schedule_bc": ("xiaomi-region", "granite-2b", False),
    "formula": ("granite-2b", "xiaomi-region", True),
    "tcs_drawing": ("granite-2b", "xiaomi-region", True),
    "plan_profile": ("text-layer", "human", True),
    "scanned": ("xiaomi-page", "granite-2b", False),
    "other": ("xiaomi-region", "granite-2b", False),
}
GEOMETRY_CHECK = {"tcs_schedule", "traffic", "pavement"}  # pdfplumber-geom verifies table cell boundaries only

_DRAWING_NO = re.compile(r"/(TCS|P&P)/\d+", re.I)
_TCS_ID = re.compile(r"^TCS-?\d+[A-Z]?$", re.I)
_CLAUSE = re.compile(r"^\d+\.\d+\.\d+$")  # three-level clause numbers like 2.8.4
_FORMULA_MARK = re.compile(r"(\^|\]\d|^=$|^x$|10-0\d|\[1/)")


@dataclass
class Route:
    page_id: str
    page_class: str
    primary: str
    fallback: str
    always_review: bool
    signals: dict = field(default_factory=dict)
    escalations: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


def _numeric_rows(toks) -> int:
    """Visual rows (tokens sharing a vertical band) carrying 4 or more numbers: a table signal."""
    rows: list[list] = []
    for t in sorted(toks, key=lambda t: (t.bbox[1] + t.bbox[3]) / 2):
        cy, hh = (t.bbox[1] + t.bbox[3]) / 2, (t.bbox[3] - t.bbox[1]) / 2
        if rows and abs(rows[-1][0] - cy) <= max(hh, 1e-4):
            rows[-1][1].append(t.text)
        else:
            rows.append([cy, [t.text]])
    return sum(1 for _, ws in rows if sum(norm_number(w) is not None for w in ws) >= 4)


def _signals(layer: PageLayer) -> dict:
    toks = [t for t in layer.tokens if t.status == "visible"]
    words = [t.text for t in toks]
    up = " ".join(words).upper()
    numeric_lines = _numeric_rows(toks)
    return {
        "landscape": layer.width_px > layer.height_px,
        "words": len(toks),
        "drawing_no": bool(_DRAWING_NO.search(layer.text)),
        "drawing_no_kind": (_DRAWING_NO.search(layer.text).group(1).upper()
                            if _DRAWING_NO.search(layer.text) else None),
        "tcs_ids": sum(1 for w in words if _TCS_ID.match(w)),
        "chainages": sum(1 for w in words if norm_number(w) and "+" in (norm_number(w) or "")),
        "cross_section_vocab": sum(k in up for k in ("CAMBER", "CARRIAGEWAY", "SUBGRADE", "GSB", "SHOULDER")),
        "profile_vocab": sum(k in up for k in ("HIP CH", "FRL", "PROFILE", "VERTICAL", "SUPER ELEVATION",
                                               "SUPER-ELEVATION")),
        "traffic_header": any(k in up for k in ("TRAFFIC SURVEY REPORT", "AXLE LOAD SURVEY REPORT",
                                                "MSA CALCULATION", "PCU PROJECTION")),
        "pavement_header": "PAVEMENT DESIGN REPORT" in up,
        "concession_header": "HYBRID ANNUITY MODE" in up or "SCHEDULE-B" in up or "SCHEDULE B" in up
                             or "SCHEDULE-C" in up or "SCHEDULE C" in up,
        "clauses": sum(1 for w in words if _CLAUSE.match(w)),
        "formula_marks": sum(1 for w in words if _FORMULA_MARK.search(w)),
        "numeric_lines": numeric_lines,
        "junk_layer": bool(layer.health.get("junk_layer", {}).get("flag")),
        "image_only": bool(layer.health.get("image_only", {}).get("flag")),
    }


def classify(layer: PageLayer) -> tuple[str, dict]:
    s = _signals(layer)
    if s["image_only"]:
        return "scanned", s
    if s["drawing_no_kind"] == "P&P" or s["profile_vocab"] >= 2:
        return "plan_profile", s
    if s["drawing_no_kind"] == "TCS" or (s["landscape"] and s["cross_section_vocab"] >= 3) or (
            s["junk_layer"] and s["cross_section_vocab"] >= 2):
        return "tcs_drawing", s
    if s["concession_header"] and s["clauses"] >= 1:
        return "schedule_bc", s
    if s["tcs_ids"] >= 5 and s["chainages"] >= 10:
        return "tcs_schedule", s
    if s["concession_header"]:
        return "schedule_bc", s
    if s["pavement_header"] or s["traffic_header"]:
        if s["formula_marks"] >= 6 and s["numeric_lines"] == 0:
            return "formula", s
        return ("pavement" if s["pavement_header"] else "traffic"), s
    return "other", s


def route(layer: PageLayer) -> Route:
    cls, s = classify(layer)
    primary, fallback, review = ROUTES[cls]
    esc = []
    if s["formula_marks"] >= 4 and cls not in ("formula",):
        esc.append("formula_present: escalate formula regions to granite-2b (F10: pending A4b benchmark)")
    if s["junk_layer"]:
        esc.append("junk_text_layer: values from OCR need a second engine or human review")
    if layer.health.get("hidden_text"):
        esc.append("hidden_text: human review")
    if layer.health.get("image_only_regions"):
        esc.append("image_only_regions: xiaomi-region on those regions")
    # run-time triggers (checked after the engine runs; listed so the caller wires them)
    esc.append("runtime: <=3 regions, prose/empty output, validator failure or engine disagreement -> fallback + review")
    if cls in GEOMETRY_CHECK:
        esc.append("table_geometry: pdfplumber-geom cross-check of cell boundaries (never values)")
    return Route(layer.page_id, cls, primary, fallback, review, s, esc)
