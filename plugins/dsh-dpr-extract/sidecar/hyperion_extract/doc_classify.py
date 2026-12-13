"""Spec 03 (AC3.1-3.3): deterministic DPR document classifier. No model.

Reads the text layer of the first pages (cover, title block, contents) plus the file name.
Title text outweighs the file name. Every decision quotes the words it was made on.
"""
from __future__ import annotations

import re
from pathlib import Path

CLASSIFIER_VERSION = "doc_classify/1"
FLOOR = 0.6
MARGIN = 0.15
PAGES = 3

# (doc_type, [(pattern, weight)]) - patterns are matched case-insensitively.
RULES: list[tuple[str, list[tuple[str, float]]]] = [
    ("schedule_a", [(r"\bschedule[\s\-]*[\"'‘“]?a\b(?![\-\w])", 3.0), (r"site of the project", 1.0)]),
    ("schedule_b", [(r"\bschedule[\s\-]*[\"'‘“]?b\b(?![\-\w])", 3.0), (r"development of the project", 1.0)]),
    ("schedule_c", [(r"\bschedule[\s\-]*[\"'‘“]?c\b(?![\-\w])", 3.0), (r"project facilities", 1.0)]),
    ("schedule_d", [(r"\bschedule[\s\-]*[\"'‘“]?d\b(?![\-\w])", 3.0), (r"specifications and standards", 1.0)]),
    ("traffic_report", [(r"traffic\s+(survey|study)\s+report", 3.0), (r"traffic\s+(survey|study|volume count)", 1.5), (r"\b(aadt|pcu)\b", 0.5)]),
    ("pavement_report", [(r"pavement\s+design\s+report", 3.0), (r"pavement\s+design", 1.5), (r"\b(msa|cbr)\b", 0.5), (r"irc[:\s]*37", 0.5)]),
    ("tcs_schedule", [(r"tcs\s+schedule", 3.0), (r"schedule\s+of\s+(typical\s+)?cross[\s\-]*sections?", 3.0)]),
    ("tcs_drawing", [(r"typical\s+cross[\s\-]*sections?", 2.0), (r"\btcs\b", 1.0)]),
    ("plan_profile", [(r"plan\s*(and|&)\s*profile", 3.0), (r"\bp\s*&\s*p\b", 1.0)]),
    ("cost_estimate", [(r"cost\s+estimate", 3.0), (r"\b(boq|bill of quantities|abstract of cost)\b", 2.0)]),
    ("main_report", [(r"main\s+report", 3.0), (r"detailed\s+project\s+report", 1.5), (r"\bdpr\b", 0.5)]),
]
TYPES = [t for t, _ in RULES] + ["other"]


def _hits(text: str, pats):
    out = []
    for pat, w in pats:
        m = re.search(pat, text, re.I)
        if m:
            out.append((w, m))
    return out


def _quote(text: str, m: re.Match, pad: int = 40) -> str:
    a, b = max(0, m.start() - pad), min(len(text), m.end() + pad)
    return re.sub(r"\s+", " ", text[a:b]).strip()


def classify_text(filename: str, pages: list[str]) -> dict:
    """pages: text of the first pages in order (may be empty strings for a scanned PDF)."""
    name = re.sub(r"[_\-.]+", " ", Path(filename).stem)
    has_text = any(len(p.strip()) > 40 for p in pages)
    scores: dict[str, float] = {}
    evidence: dict[str, list[dict]] = {}
    for t, pats in RULES:
        s = 0.0
        ev: list[dict] = []
        for i, txt in enumerate(pages[:PAGES]):
            for w, m in _hits(txt, pats):
                s += w * (1.0 if i == 0 else 0.6)  # cover page counts most
                ev.append({"page": i + 1, "quote": _quote(txt, m), "source": "text"})
        for w, m in _hits(name, pats):
            s += w * 0.5  # file name counts half of the title text
            ev.append({"page": None, "quote": filename, "source": "filename"})
        if s:
            scores[t], evidence[t] = s, ev
    # A specific type found in text beats the generic main_report hit (a schedule mentions "DPR" too)
    if len(scores) > 1 and "main_report" in scores and not re.search(r"main\s+report", " ".join(pages[:1] + [name]), re.I):
        scores["main_report"] *= 0.3
    if not scores:
        return {"doc_type": "other", "confidence": 0.0, "status": "needs_officer", "basis": "no known title words",
                "evidence": [], "alternatives": [], "version": CLASSIFIER_VERSION, "text_layer": has_text}
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    total = sum(scores.values())
    best, bs = ranked[0]
    conf = min(1.0, bs / 4.0) * (bs / total)
    second = ranked[1][1] / total if len(ranked) > 1 else 0.0
    margin = bs / total - second
    status = "classified"
    if not has_text:
        status, conf = "needs_officer", min(conf, 0.5)
        basis = "file name only (no text layer)"
    else:
        basis = "title text" if any(e["source"] == "text" for e in evidence[best]) else "file name"
    if conf < FLOOR or margin < MARGIN:
        status = "needs_officer"
    return {"doc_type": best, "confidence": round(conf, 2), "status": status, "basis": basis,
            "evidence": evidence[best][:3],
            "alternatives": [{"doc_type": t, "score": round(s / total, 2)} for t, s in ranked[1:3]],
            "version": CLASSIFIER_VERSION, "text_layer": has_text}


def classify(pdf_path) -> dict:
    import pymupdf
    pdf_path = Path(pdf_path)
    with pymupdf.open(pdf_path) as d:
        pages = [d[i].get_text() for i in range(min(PAGES, d.page_count))]
        n = d.page_count
    out = classify_text(pdf_path.name, pages)
    out["pages"] = n
    return out
