"""Spec 02 AC2.1: project identity facts read from the DPR's own text layer.

What the DPR is (scope, NH number, from and to, design chainage, state, design length, report stage,
consultant) is stored as ordinary engineering facts (fact_key / parameter_code ``project.*``), each with
the page it was read from and the exact sentence it came from, so the workbench Overview can build its
two-sentence summary with source chips. Pure pattern matching over the PDF text layer: no model, no
guessing. A value whose pattern does not match is simply not stored; the Overview then says
"not found in the DPR".

Only the main report is read (doc_type ``main_report``). Pages are read in order and the first match
wins, so the cover and the running page header are preferred over later restatements.
"""
from __future__ import annotations

import json
import re

from .db import lineage_event

ENGINE = "textlayer-regex"
ENGINE_VERSION = "project-facts/1"

_SP = r"[\s\u00a0]+"
_DASH = r"\s*[-\u2013\u2014]\s*"

# key, label, unit, pattern; each pattern names its value group(s). Order = page-reading order of preference.
PATTERNS: list[tuple[str, str, str | None, re.Pattern]] = [
    ("project.lanes_existing", "Existing lanes", "lanes",
     re.compile(r"Upgradation of (?:the )?Existing (?P<v>\d+)\s*-?\s*Lane", re.I)),
    ("project.lanes_proposed", "Proposed lanes", "lanes",
     re.compile(r"Upgradation of (?:the )?Existing \d+\s*-?\s*Lane(?:s)? to (?P<v>\d+)\s*-?\s*Lane", re.I)),
    ("project.nh_no", "NH number", None,
     re.compile(r"\bNH\s*No\.?\s+(?P<v>NH\s*-\s*\d+[A-Z]{0,2})\b")),
    ("project.nh_no", "NH number", None,
     re.compile(r"Section of (?:National Highway \(NH\)\s*-?\s*|)(?P<v>NH\s*-\s*\d+[A-Z]{0,2})\b")),
    ("project.from", "From", None,
     re.compile(r"Origin\s*-?\s*Destination\s+(?P<v>.+?)" + _DASH + r"(?P<to>[A-Z][A-Za-z .]+?)(?=\s+(?:Major Towns|Existing|Terrain|NH No)\b|\s*$)")),
    ("project.chainage_start", "Design chainage from", "km",
     re.compile(r"Design Chainage" + _SP + r"(?:km\s*)?(?P<v>\d{1,4}\+\d{3})\s*(?:km\s*)?to\s*(?:km\s*)?(?P<to>\d{1,4}\+\d{3})", re.I)),
    ("project.state", "State", None,
     re.compile(r"\bin the State of (?P<v>[A-Z][a-z]+(?: (?!The\b|This\b|In\b|And\b|Draft\b)[A-Z][a-z]+)?)")),
    ("project.design_length", "Design length", "km",
     re.compile(r"design length of the (?:proposed )?(?:highway )?(?:alignment|project highway|project road) is (?P<v>\d+(?:\.\d+)?)\s*km", re.I)),
    ("project.report_stage", "Report", None,
     re.compile(r"\b(?P<v>(?:DRAFT|FINAL|REVISED)\s+(?:DPR|DETAILED PROJECT REPORT)\s*\((?:MAIN REPORT|[A-Z ]+)\))\s+(?P<date>(?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+\d{4})?")),
    ("project.consultant", "Prepared by", None,
     re.compile(r"Prepared\s*(?:&|and)\s*Submitted\s+By\s+(?P<v>[A-Z].+?(?:Ltd\.?|Limited|LLP|Pvt\.? Ltd\.?)(?:\s+in association with\s+[A-Z][^\n]+?(?:India|Ltd\.?|Limited|LLP))?)(?=\s|$)", re.I)),
]

# Second value carried by some patterns: group name -> (fact key, label, unit)
PAIRED = {"to": {"project.from": ("project.to", "To", None), "project.chainage_start": ("project.chainage_end", "Design chainage to", "km")},
          "date": {"project.report_stage": ("project.report_date", "Report date", None)}}

KEYS = ["project.lanes_existing", "project.lanes_proposed", "project.nh_no", "project.from", "project.to", "project.chainage_start",
        "project.chainage_end", "project.state", "project.design_length", "project.report_stage", "project.report_date", "project.consultant"]


def _clean(v: str) -> str:
    v = re.sub(r"\s+", " ", v).strip(" ,.;:")
    return re.sub(r"NH\s*-\s*", "NH-", v)


def _titleish(v: str) -> str:
    """DRAFT DPR (MAIN REPORT) -> Draft DPR (Main Report); keeps acronyms (DPR, NH) as printed."""
    def word(w):
        core = w.strip("()")
        if core in ("DPR", "NH") or not core.isupper():
            return w
        return w.replace(core, core.capitalize())
    return " ".join(word(w) for w in v.split(" "))


def _quote(text: str, m: re.Match, pad: int = 60) -> str:
    a, b = max(0, m.start() - pad), min(len(text), m.end() + pad)
    return ("…" if a else "") + re.sub(r"\s+", " ", text[a:b]).strip() + ("…" if b < len(text) else "")


def extract_identity(pages: list[tuple[int, str]]) -> list[dict]:
    """pages: (pdf_page_index, text) in reading order -> facts [{fact_key, label, value, unit, page_index, quote}].
    First match per key wins; nothing is inferred when a pattern does not match."""
    out: dict[str, dict] = {}
    for idx, text in pages:
        flat = re.sub(r"\s+", " ", text or "")
        for key, label, unit, pat in PATTERNS:
            if key in out:
                continue
            m = pat.search(flat)
            if not m or not m.group("v"):
                continue
            val = _clean(m.group("v"))
            if key == "project.report_stage":
                val = _titleish(val)
            out[key] = {"fact_key": key, "label": label, "value": val, "unit": unit, "page_index": idx, "quote": _quote(flat, m)}
            for g, by_key in PAIRED.items():
                if key in by_key and g in m.groupdict() and m.group(g):
                    k2, l2, u2 = by_key[key]
                    v2 = _clean(m.group(g))
                    if k2 == "project.report_date":
                        v2 = v2.title()
                    out.setdefault(k2, {"fact_key": k2, "label": l2, "value": v2, "unit": u2, "page_index": idx, "quote": _quote(flat, m)})
    return [out[k] for k in KEYS if k in out]


def _pages(conn, revision_id) -> list[tuple[int, str]]:
    rows = conn.execute("SELECT pdf_page_index, text FROM core.evidence_chunks WHERE revision_id=%s AND is_active "
                        "ORDER BY pdf_page_index, coalesce(char_start, 0)", (revision_id,)).fetchall()
    pages: dict[int, list[str]] = {}
    for r in rows:
        pages.setdefault(r["pdf_page_index"], []).append(r["text"])
    return [(i, " ".join(t)) for i, t in sorted(pages.items())]


def run(conn, project_id: str) -> dict:
    """Read the project's live main report and (re)store its project.* facts. Returns {revision_id, found, missing}."""
    rev = conn.execute("SELECT r.id FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id "
                       "WHERE d.project_id=%s AND d.doc_type='main_report' AND r.superseded_by IS NULL ORDER BY r.registered_at DESC LIMIT 1",
                       (project_id,)).fetchone()
    if not rev:
        return {"revision_id": None, "found": [], "missing": KEYS, "note": "no main report registered"}
    rid = rev["id"]
    facts = extract_identity(_pages(conn, rid))
    conn.execute("UPDATE core.engineering_facts SET is_active=false WHERE revision_id=%s AND fact_key LIKE 'project.%%' AND is_active", (rid,))
    for f in facts:
        printed = conn.execute("SELECT printed_page_label FROM core.page_classifications WHERE revision_id=%s AND pdf_page_index=%s",
                               (rid, f["page_index"])).fetchone()
        row = conn.execute(
            "INSERT INTO core.engineering_facts (project_id, revision_id, fact_key, label, parameter_code, raw_value, raw_unit, unit, "
            "pdf_page_index, printed_page_label, engine, status, reason, evidence) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'verified',%s,%s) RETURNING id",
            (project_id, rid, f["fact_key"], f["label"], f["fact_key"], f["value"], f["unit"], f["unit"], f["page_index"],
             printed["printed_page_label"] if printed else None, ENGINE, "read from the PDF text layer (" + ENGINE_VERSION + ")",
             json.dumps([{"quote": f["quote"]}]))).fetchone()
        lineage_event(conn, project_id, "fact_extracted", "fact", row["id"], [rid], {"key": f["fact_key"], "engine": ENGINE_VERSION})
    found = [f["fact_key"] for f in facts]
    return {"revision_id": str(rid), "found": found, "missing": [k for k in KEYS if k not in found]}
