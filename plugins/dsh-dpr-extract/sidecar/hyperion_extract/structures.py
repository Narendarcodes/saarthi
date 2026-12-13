"""Structure-count tables read from the PDF text layer (owner 13 Dec 2026: DPR vs Schedule, XDOC-SCH-01).

Two tables state how many structures of each type the project proposes:

* the DPR Main Report, "Table 6-8 Proposed improvement to structures along project road"
  (Sr. No. | Structure | Retain | Widening | Reconstruction | New Construction | Total);
* the Schedule (Schedule B, para 7.7 "A summary of Culverts, Bridges and Structures shall be presented as
  follows": Sr. No. | Name of the Structure | Total Numbers | Remarks), which continues on the next page
  under a repeated header.

Both are ruled tables with a usable text layer, so they are read with PyMuPDF ``find_tables`` (no model):
the caption locates the table, the header row names the structure and total columns, and every numbered
row becomes one ``xdoc.structure_count`` fact {type, count, doc, table, row_no} with its row bbox. Each fact
is reconciled against the text layer like every other fact (a count that is not printed on the page is
stored as a conflict). Nothing here computes a value: counts are copied as printed ("95 Nos.", "02", "-").
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from .adapters import Candidate
from .db import lineage_event
from .facts import upsert_fact
from .reconcile import reconcile_fact
from .textlayer import load_pdf_page

CODE = "xdoc.structure_count"
ENGINE = "pymupdf-find_tables"
PARAMS = "structures:v1"
DPR_DOC_TYPES = ("main_report",)

# caption regex -> how the table is named from the caption text
_DPR_CAPTION = re.compile(r"(Table\s+\d+\s*[-.]\s*\d+)\s+Proposed\s+improvement\s+to\s+structures", re.I)
_SCHED_CAPTION = re.compile(r"(?:(\d+(?:\.\d+)+)\s+)?A\s+summary\s+of\s+culverts,?\s+bridges\s+and\s+structures", re.I)
_SR = re.compile(r"^\s*(\d+)\s*\.?\s*$")


def _clean(s) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def doc_role_label(doc_type: str) -> str:
    """'main_report' -> 'DPR Main Report'; 'schedule_b' -> 'Schedule B'."""
    if doc_type == "main_report":
        return "DPR Main Report"
    m = re.match(r"^schedule_([a-z])$", doc_type or "")
    return f"Schedule {m.group(1).upper()}" if m else (doc_type or "document")


def table_rows(rows: list[list]) -> tuple[list[dict], bool]:
    """Rows of one extracted table (``Table.extract()``) -> ([{row, row_no, type, count}], header_found).

    The header is the rows above the first numbered row; the structure column is the one whose header names
    "Structure", the count column the right-most one whose header says "Total". Rows without a serial number
    or a structure name are skipped (header fragments, blank separators)."""
    first = next((i for i, r in enumerate(rows) if r and r[0] is not None and _SR.match(str(r[0])) and any(_clean(c) for c in r[1:])), None)
    if first is None:
        return [], False
    head = rows[:first]
    ncol = max(len(r) for r in rows)
    col_text = [" ".join(_clean(r[c]) for r in head if c < len(r) and r[c]) .lower() for c in range(ncol)]
    name_col = next((c for c, t in enumerate(col_text) if "structure" in t), None)
    total_col = next((c for c in range(ncol - 1, -1, -1) if "total" in col_text[c]), None)
    if name_col is None or total_col is None or name_col == total_col:
        return [], False
    out = []
    for i, r in enumerate(rows[first:], start=first):
        if not r or r[0] is None:
            continue
        m = _SR.match(str(r[0]))
        name = _clean(r[name_col]) if name_col < len(r) else ""
        if not m or not name:
            continue
        count = _clean(r[total_col]) if total_col < len(r) else ""
        out.append({"row": i, "row_no": int(m.group(1)), "type": name, "count": count})
    return out, True


def _norm_bbox(b, page) -> list[float] | None:
    if not b:
        return None
    W, H = page.rect.width, page.rect.height
    return [round(b[0] / W, 5), round(b[1] / H, 5), round(b[2] / W, 5), round(b[3] / H, 5)]


def _page_tables(page):
    try:
        return page.find_tables().tables
    except Exception:  # a page PyMuPDF cannot segment is simply not read
        return []


def read_document(pdf_path: str | Path, doc_type: str) -> list[dict]:
    """All structure-count rows of one document: [{page, table, type, count, row_no, bbox, needle}]."""
    import pymupdf

    caption = _DPR_CAPTION if doc_type in DPR_DOC_TYPES else _SCHED_CAPTION
    doc = pymupdf.open(str(pdf_path))
    out: list[dict] = []
    try:
        for pi in range(len(doc)):
            page = doc[pi]
            m = caption.search(_clean(page.get_text()))
            if not m:
                continue
            if doc_type in DPR_DOC_TYPES:
                table = re.sub(r"\s*([-.])\s*", r"\1", _clean(m.group(1)))
            else:
                table = f"para {m.group(1)}" if m.group(1) else "structure summary"
            hits = page.search_for(m.group(0).split()[-1]) if m else []  # 'structures' -> caption y
            cap_y = min((h.y0 for h in hits), default=0)
            last_no, found = 0, False
            for p in range(pi, min(pi + 3, len(doc))):  # the table, then its continuation pages
                pg = doc[p]
                cont = False
                for t in sorted(_page_tables(pg), key=lambda t: t.bbox[1]):
                    if p == pi and t.bbox[3] < cap_y:
                        continue
                    rows, ok = table_rows(t.extract())
                    if not ok or not rows:
                        continue
                    if found and rows[0]["row_no"] <= last_no:
                        break
                    for r in rows:
                        row = t.rows[r["row"]] if r["row"] < len(t.rows) else None
                        num = re.match(r"^\s*(\d+)", r["count"])
                        out.append({"page": p, "table": table, "type": r["type"], "count": r["count"], "row_no": r["row_no"],
                                    "bbox": _norm_bbox(row.bbox if row else None, pg), "needle": num.group(1) if num else r["count"] or r["type"]})
                    last_no, found, cont = rows[-1]["row_no"], True, True
                    break  # one table per page belongs to this list
                if found and not cont:
                    break
            if found:
                break
    finally:
        doc.close()
    return out


def _revisions(conn, project_id):
    return conn.execute(
        "SELECT r.id, r.storage_uri, d.doc_type FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id "
        "WHERE d.project_id=%s AND r.superseded_by IS NULL AND (d.doc_type = ANY(%s) OR d.doc_type LIKE 'schedule\\_%%') ORDER BY d.doc_type",
        (project_id, list(DPR_DOC_TYPES))).fetchall()


def extract(conn, project_id: str, force: bool = False) -> dict:
    """Read the structure-count tables of every current DPR Main Report and Schedule revision into facts.

    Idempotent: a revision already read by this extractor (same engine and params) is skipped unless ``force``.
    A revision whose PDF is not on disk is skipped and named in the summary."""
    import pymupdf

    summary = {"facts": 0, "revisions": [], "skipped": []}
    for rev in _revisions(conn, project_id):
        done = conn.execute("SELECT 1 FROM core.extraction_runs WHERE revision_id=%s AND engine=%s AND params_hash=%s AND status='ok' LIMIT 1",
                            (rev["id"], ENGINE, PARAMS)).fetchone()
        if done and not force:
            continue
        path = Path(rev["storage_uri"] or "")
        if not path.is_file():
            summary["skipped"].append({"revision_id": str(rev["id"]), "reason": "file not found"})
            continue
        try:
            rows = read_document(path, rev["doc_type"])
        except Exception as e:  # unreadable PDF: record nothing, say why
            summary["skipped"].append({"revision_id": str(rev["id"]), "reason": f"unreadable: {type(e).__name__}"})
            continue
        run = conn.execute(
            "INSERT INTO core.extraction_runs (revision_id, stage, engine, engine_version, params_hash, mode, host, device, finished_at) "
            "VALUES (%s,'stage2',%s,%s,%s,'live','local','cpu',now()) RETURNING id",
            (rev["id"], ENGINE, f"pymupdf {pymupdf.VersionBind}", PARAMS)).fetchone()["id"]
        lineage_event(conn, project_id, "extraction_run", "extraction_run", run, [rev["id"]], {"engine": ENGINE, "mode": "live", "codes": [CODE]})
        by_page: dict[int, list[dict]] = {}
        for r in rows:
            by_page.setdefault(r["page"], []).append(r)
        n = 0
        for pi, items in sorted(by_page.items()):
            pc = conn.execute("SELECT printed_page_label FROM core.page_classifications WHERE revision_id=%s AND pdf_page_index=%s",
                              (rev["id"], pi)).fetchone()
            if pc is None:
                summary["skipped"].append({"revision_id": str(rev["id"]), "page": pi, "reason": "page not ingested"})
                continue
            payload = {"engine": ENGINE, "mode": "live", "page_index": pi, "rows": items}
            ps = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
            art = conn.execute(
                "INSERT INTO core.extracted_artifacts (run_id, revision_id, artifact_type, anchor, anchor_key, payload, payload_sha256) "
                "VALUES (%s,%s,'engine_output',%s,%s,%s,%s) RETURNING id",
                (run, rev["id"], json.dumps({"page": pi}), f"p{pi}", json.dumps(payload, default=str), ps)).fetchone()["id"]
            layer, _img, _ocr, _cov = load_pdf_page(path, pi, 72)
            for r in items:
                val = {"type": r["type"], "count": r["count"], "doc": rev["doc_type"], "table": r["table"], "row_no": r["row_no"]}
                cand = Candidate(fact_key=f"{CODE}.p{pi}.r{r['row_no']}", label=f"{CODE} {r['table']}", parameter_code=CODE,
                                 raw_value=json.dumps(val, ensure_ascii=False), bbox=r["bbox"])
                fr = reconcile_fact(cand.fact_key, layer, (ENGINE, r["needle"]))
                fr.value = cand.raw_value
                if cand.bbox is None and fr.evidence:
                    cand.bbox = fr.evidence[0]["bbox"]
                upsert_fact(conn, project_id, rev["id"], pi, pc["printed_page_label"], cand, fr, art)
                n += 1
        summary["facts"] += n
        summary["revisions"].append({"revision_id": str(rev["id"]), "doc_type": rev["doc_type"], "rows": n})
    return summary
