"""M7: deterministic and cross-document engineering validators (design doc section 6.7).

Each check returns a list of ``Finding`` (empty means the check passed). The
checks take plain Python values (rows, dicts, strings, tokens), so they run the
same way on text-layer tables, engine tables or officer-approved tables.
Severity follows the Review Desk scale: Critical / Major / Minor / Advisory.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

from .normalize import chainage_to_m, norm_text, to_float


@dataclass
class Finding:
    check: str
    severity: str
    message: str
    evidence: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


def _num(v):
    if v is None:
        return None
    t = str(v).strip()
    if t in ("-", "", "~", "\u2013"):
        return 0.0 if t in ("-", "\u2013") else None
    return to_float(t)


# ------------------------------------------------------------ deterministic

def check_chainage_lengths(rows: list[dict], page: str = "", tol_m: float = 0.5) -> list[Finding]:
    """Length = To - From for each row; chainage increasing and continuous (From == previous To)."""
    out, prev_to = [], None
    for r in rows:
        f, t, ln = chainage_to_m(r["from"]), chainage_to_m(r["to"]), _num(r.get("length"))
        sr = r.get("sr")
        if f is None or t is None:
            out.append(Finding("chainage_parse", "Minor", f"row {sr}: chainage not parseable",
                               {"page": page, "row": sr, "from": r["from"], "to": r["to"]}))
            continue
        if t <= f:
            out.append(Finding("chainage_order", "Major", f"row {sr}: To {r['to']} is not after From {r['from']}",
                               {"page": page, "row": sr}))
        if ln is not None and abs((t - f) - ln) > tol_m:
            out.append(Finding("length_vs_chainage", "Major",
                               f"row {sr}: printed length {r.get('length')} but To-From = {t - f}",
                               {"page": page, "row": sr, "printed": r.get("length"), "computed": t - f}))
        if prev_to is not None and f != prev_to:
            out.append(Finding("chainage_continuity", "Major",
                               f"row {sr}: From {r['from']} does not continue previous To",
                               {"page": page, "row": sr, "gap_m": f - prev_to}))
        prev_to = t
    return out


def check_total(values: list, printed_total, label: str, page: str = "", tol: float = 0.5) -> list[Finding]:
    nums = [_num(v) for v in values]
    s = sum(v for v in nums if v is not None)
    pt = _num(printed_total)
    if pt is None or abs(s - pt) <= tol:
        return []
    return [Finding("column_total", "Major", f"{label}: rows sum to {s:g} but printed total is {printed_total}",
                    {"page": page, "sum": s, "printed": printed_total})]


def check_row_total(rows: list[dict], page: str = "", tol: float = 0.5) -> list[Finding]:
    """Row Total = LHS + RHS (a dash counts as 0)."""
    out = []
    for r in rows:
        l, rr, tot = _num(r.get("lhs")), _num(r.get("rhs")), _num(r.get("total"))
        if None in (l, rr, tot):
            continue
        if abs(l + rr - tot) > tol:
            out.append(Finding("row_total", "Major",
                               f"row {r.get('sr')}: LHS {r.get('lhs')} + RHS {r.get('rhs')} = {l + rr:g} "
                               f"but Total prints {r.get('total')}",
                               {"page": page, "row": r.get("sr")}))
    return out


def check_cumulative(years: list, totals: list, cumulative: list, page: str = "", tol: float = 0.02) -> list[Finding]:
    """Cumulative MSA = previous cumulative + this year's Total MSA (2-decimal printing tolerance)."""
    out, prev = [], None
    for y, t, c in zip(years, totals, cumulative):
        tv, cv = _num(t), _num(c)
        if cv is None:          # merged label cells such as "DPR+ Construction Period"
            prev = None
            continue
        if prev is not None and tv is not None:
            expect = prev + tv
            if abs(expect - cv) > tol + 0.005:
                out.append(Finding("cumulative_msa", "Critical",
                                   f"{y}: cumulative MSA {c} but previous {prev:.2f} + {t} = {expect:.2f}",
                                   {"page": page, "year": y, "printed": c, "expected": round(expect, 2)}))
        prev = cv
    return out


def check_year_ranges(text: str, page: str = "") -> list[Finding]:
    out = []
    for a, b in re.findall(r"\b((?:19|20)\d{2})\s*(?:to|-|\u2013)\s*((?:19|20)\d{2})\b", text):
        if int(b) < int(a):
            out.append(Finding("year_range", "Minor", f"period '{a} to {b}' ends before it starts",
                               {"page": page, "printed": f"{a} to {b}"}))
    return out


def check_required_fields(text: str, page: str = "",
                          fields=("VDF", "LDF", "MSA", "growth", "design period")) -> list[Finding]:
    t = norm_text(text)
    missing = [f for f in fields if norm_text(f) not in t]
    if not missing:
        return []
    return [Finding("required_fields", "Major", f"missing: {', '.join(missing)}", {"page": page, "missing": missing})]


def check_duplicate_rows(rows: list[tuple], page: str = "") -> list[Finding]:
    seen, out = {}, []
    for i, r in enumerate(rows):
        key = tuple(norm_text(str(v)) for v in r)
        if key in seen:
            out.append(Finding("duplicate_row", "Major", f"row {i + 1} repeats row {seen[key] + 1}",
                               {"page": page, "row": i + 1}))
        else:
            seen[key] = i
    return out


# ---------------------------------------------------------- cross-document

def check_vdf_consistency(a: dict, b: dict, page_a: str, page_b: str) -> list[Finding]:
    """VDF per vehicle class must match between the traffic and pavement chapters; detects swaps."""
    out, keys = [], [k for k in a if k in b]
    bad = [k for k in keys if _num(a[k]) != _num(b[k])]
    for i, k1 in enumerate(bad):
        for k2 in bad[i + 1:]:
            if _num(a[k1]) == _num(b[k2]) and _num(a[k2]) == _num(b[k1]):
                out.append(Finding("vdf_swap", "Critical",
                                   f"VDF {k1}/{k2} swapped: {page_a} {a[k1]}/{a[k2]} vs {page_b} {b[k1]}/{b[k2]}",
                                   {"pages": [page_a, page_b], "classes": [k1, k2]}))
                bad = [k for k in bad if k not in (k1, k2)]
    for k in bad:
        out.append(Finding("vdf_mismatch", "Critical", f"VDF {k}: {page_a} {a[k]} vs {page_b} {b[k]}",
                           {"pages": [page_a, page_b], "class": k}))
    return out


def check_title_vs_drawing(title: str, drawing_labels: list[str], page: str = "") -> list[Finding]:
    """A title that says 'WITHOUT CONNECTING ROAD' must not sit on a drawing that labels a connecting road."""
    t = norm_text(title)
    labels = [norm_text(x) for x in drawing_labels]
    has_cr_label = any("connecting road" in x and "without" not in x for x in labels)
    if "without connecting road" in t and has_cr_label:
        return [Finding("title_vs_drawing", "Major",
                        "title says WITHOUT CONNECTING ROAD but the drawing labels a connecting road",
                        {"page": page})]
    if "with connecting road" in t and not has_cr_label:
        return [Finding("title_vs_drawing", "Major",
                        "title says WITH CONNECTING ROAD but no connecting road is labelled", {"page": page})]
    return []


STRUCTURE_TYPES = ("P.C", "HPC", "MNB", "MJB", "LVUP", "VUP", "PUP", "SVUP", "BOX", "SLAB", "ROB", "CUL")


def check_structure_labels(tokens: list, chainage: str, page: str = "", radius: float = 0.03) -> list[Finding]:
    """All structure-type labels found near each occurrence of ``chainage`` must agree.

    ``tokens`` are M1 tokens (text + normalised bbox). Labels are looked for
    within ``radius`` (page fraction) of each chainage token, including "TYPE: X" forms.
    """
    hits = [t for t in tokens if norm_text(t.text) == norm_text(chainage)]
    found = {}
    for h in hits:
        cx, cy = (h.bbox[0] + h.bbox[2]) / 2, (h.bbox[1] + h.bbox[3]) / 2
        for t in tokens:
            tx, ty = (t.bbox[0] + t.bbox[2]) / 2, (t.bbox[1] + t.bbox[3]) / 2
            if abs(tx - cx) <= radius and abs(ty - cy) <= radius:
                w = t.text.upper().replace("TYPE:", "").strip(" :")
                if w in STRUCTURE_TYPES:
                    found.setdefault(w, []).append([round(v, 4) for v in t.bbox])
    if len(found) > 1:
        return [Finding("structure_label", "Major",
                        f"{chainage} labelled as {' and '.join(sorted(found))} in different places",
                        {"page": page, "labels": sorted(found)})]
    return []
