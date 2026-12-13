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
PARAMS = "structures:v2"  # + ":llm" / ":caption" / ":none", and ":nollm" when no model was allowed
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


def table_rows(rows: list[list], hints: dict | None = None) -> tuple[list[dict], bool]:
    """Rows of one extracted table (``Table.extract()``) -> ([{row, row_no, type, count}], header_found).

    The header is the rows above the first numbered row; the structure column is the one whose header names
    "Structure", the count column the right-most one whose header says "Total". When the header is worded
    otherwise, ``hints`` ({name_column, total_column}: header texts the locator validated on the page) name the
    columns instead. Rows without a serial number or a structure name are skipped (header fragments, blank
    separators)."""
    first = next((i for i, r in enumerate(rows) if r and r[0] is not None and _SR.match(str(r[0])) and any(_clean(c) for c in r[1:])), None)
    if first is None:
        return [], False
    head = rows[:first]
    ncol = max(len(r) for r in rows)
    col_text = [" ".join(_clean(r[c]) for r in head if c < len(r) and r[c]) .lower() for c in range(ncol)]
    name_col = next((c for c, t in enumerate(col_text) if "structure" in t), None)
    total_col = next((c for c in range(ncol - 1, -1, -1) if "total" in col_text[c]), None)
    hints = hints or {}
    if name_col is None and hints.get("name_column"):
        h = _clean(hints["name_column"]).lower()
        name_col = next((c for c, t in enumerate(col_text) if t and (h in t or t in h)), None)
    if total_col is None and hints.get("total_column"):
        h = _clean(hints["total_column"]).lower()
        total_col = next((c for c in range(ncol - 1, -1, -1) if col_text[c] and (h in col_text[c] or col_text[c] in h)), None)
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


def _caption(doc_type: str):
    return _DPR_CAPTION if doc_type in DPR_DOC_TYPES else _SCHED_CAPTION


def _caption_table(m, doc_type: str) -> str:
    if doc_type in DPR_DOC_TYPES:
        return re.sub(r"\s*([-.])\s*", r"\1", _clean(m.group(1)))
    return f"para {m.group(1)}" if m.group(1) else "structure summary"


def _read_from(doc, pi: int, table: str, cap_y: float = 0, hints: dict | None = None, start_here: bool = False) -> list[dict]:
    """The numbered structure table that starts on page ``pi`` below ``cap_y``, then its continuation pages.
    ``start_here``: the table must start on ``pi`` itself (the locator named that page)."""
    out: list[dict] = []
    last_no, found = 0, False
    for p in range(pi, min(pi + 3, len(doc))):  # the table, then its continuation pages
        pg = doc[p]
        cont = False
        for t in sorted(_page_tables(pg), key=lambda t: t.bbox[1]):
            if p == pi and t.bbox[3] < cap_y:
                continue
            rows, ok = table_rows(t.extract(), hints)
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
        if (found and not cont) or (start_here and not found):
            break
    return out


def _by_caption(doc, doc_type: str) -> tuple[list[dict], int | None]:
    caption = _caption(doc_type)
    for pi in range(len(doc)):
        page = doc[pi]
        m = caption.search(_clean(page.get_text()))
        if not m:
            continue
        hits = page.search_for(m.group(0).split()[-1])  # 'structures' -> caption y
        rows = _read_from(doc, pi, _caption_table(m, doc_type), min((h.y0 for h in hits), default=0))
        if rows:
            return rows, pi
    return [], None


def read_document(pdf_path: str | Path, doc_type: str) -> list[dict]:
    """All structure-count rows of one document, located by caption: [{page, table, type, count, row_no, bbox, needle}]."""
    import pymupdf

    doc = pymupdf.open(str(pdf_path))
    try:
        return _by_caption(doc, doc_type)[0]
    finally:
        doc.close()


def _target(doc_type: str) -> dict:
    """What the locator looks for, from the rule card's ``locate`` block (main_report / schedule)."""
    try:
        card = json.loads((Path(__file__).resolve().parents[2] / "schemas" / "rules" / "XDOC-SCH-01.json").read_text())
        loc = card.get("locate") or {}
    except (OSError, ValueError):
        loc = {}
    t = loc.get("main_report" if doc_type in DPR_DOC_TYPES else "schedule") or {}
    return {"describe": t.get("describe") or "the table that lists how many structures (bridges, culverts, underpasses) are proposed, with a total per structure type",
            "query": t.get("query") or "summary structures proposed bridges culverts underpass total numbers",
            "avoid": list(t.get("avoid") or []), "expect": list(t.get("expect_any") or [])}


def _by_locator(doc, doc_type: str, llm, conn=None, revision_id=None) -> tuple[list[dict], dict]:
    """Locator path: the model names page, table, columns and row meanings; code validates and reads the numbers."""
    from . import locator
    from .xdoc import canonical_types
    texts = [doc[i].get_text() for i in range(len(doc))]
    t = _target(doc_type)
    res = locator.locate(llm, t["describe"], t["query"], doc_role_label(doc_type), texts, canonical_types(),
                         conn=conn, revision_id=revision_id, avoid=t["avoid"], expect=t["expect"],
                         target=f"XDOC-SCH-01/{doc_type}")
    prov = {"model": res["model"], "retrieval": res["retrieval"], "attempts": res.get("attempts") or []}
    if res.get("ambiguous"):
        prov["ambiguous"] = res["ambiguous"]
    loc = res["location"]
    if loc is None:
        return [], {**prov, "rejected": res["reason"]}
    pi, page = loc["page"], doc[loc["page"]]
    m = _caption(doc_type).search(_clean(page.get_text()))
    if m:  # same table name and caption line as the caption path when the caption is the expected one
        table, hits = _caption_table(m, doc_type), page.search_for(m.group(0).split()[-1])
    else:
        lab = loc["table_label"] or ""
        tm = re.search(r"Table\s*\d+\s*[-.]\s*\d+", lab, re.I)
        pm = re.fullmatch(r"(?:para(?:graph)?\s*)?(\d+(?:\.\d+)+)", lab.strip(), re.I)
        table = (re.sub(r"\s*([-.])\s*", r"\1", _clean(tm.group(0))) if tm else f"para {pm.group(1)}" if pm
                 else "structure table" if doc_type in DPR_DOC_TYPES else "structure summary")
        hits = page.search_for(lab) if lab else []
    rows = _read_from(doc, pi, table, min((h.y0 for h in hits), default=0), loc["hints"], start_here=True)
    named = [r for r in rows if locator.ws(r["type"]) in loc["mapping"]]
    if not named:
        return [], {**prov, "page": pi + 1, "rejected": f"no table on p.{pi + 1} has the rows the model named"}
    from .xdoc import structure_type
    known = set(canonical_types())
    for r in rows:  # the model's meaning is used only for a label the fixed name list does not know
        typ = loc["mapping"].get(locator.ws(r["type"]))
        if typ and typ != "other" and structure_type(r["type"]) not in known:
            r["canon"] = typ
    return rows, {**prov, "page": pi + 1, "table": table, "rows_named": len(named)}


def locate_and_read(pdf_path: str | Path, doc_type: str, llm=None, *, llm_off: str | None = None,
                    conn=None, revision_id=None) -> tuple[list[dict], dict]:
    """Rows + provenance. Order (owner 13 Dec 2026): the locator when a model is allowed (``llm``), the caption
    when the locator is off or its answer fails validation, else no rows with the reason in the provenance."""
    import pymupdf

    doc = pymupdf.open(str(pdf_path))
    try:
        prov: dict = {"located_by": None}
        if llm is not None:
            rows, lp = _by_locator(doc, doc_type, llm, conn, revision_id)
            if rows:
                return rows, {**lp, "located_by": "llm"}
            prov["llm"] = lp
        else:
            prov["llm_off"] = llm_off or "no model"
        rows, pi = _by_caption(doc, doc_type)
        if rows:
            return rows, {**prov, "located_by": "caption", "page": pi + 1, "table": rows[0]["table"]}
        why = prov.get("llm", {}).get("rejected") or prov.get("llm_off")
        return [], {**prov, "reason": f"locator: {why}; caption not found"}
    finally:
        doc.close()


def _revisions(conn, project_id):
    return conn.execute(
        "SELECT r.id, r.storage_uri, d.doc_type FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id "
        "WHERE d.project_id=%s AND r.superseded_by IS NULL AND (d.doc_type = ANY(%s) OR d.doc_type LIKE 'schedule\\_%%') ORDER BY d.doc_type",
        (project_id, list(DPR_DOC_TYPES))).fetchall()


_DEFAULT = object()


def extract(conn, project_id: str, force: bool = False, llm=_DEFAULT) -> dict:
    """Read the structure-count tables of every current DPR Main Report and Schedule revision into facts.

    The table is located by the locator when a model is allowed (``llm``; default: the configured model when R5
    allows it), else by its caption. Idempotent: a revision already read by this extractor version is skipped
    unless ``force``, or unless it was read while no model was allowed and one is allowed now. A revision whose
    PDF is not on disk is skipped and named in the summary. ``summary["unlocated"]`` says why a document gave no rows."""
    import pymupdf

    llm_off = None
    if llm is _DEFAULT:
        from .locator import default_llm
        llm, llm_off = default_llm()
    summary = {"facts": 0, "revisions": [], "skipped": [], "unlocated": []}
    for rev in _revisions(conn, project_id):
        done = conn.execute("SELECT params_hash FROM core.extraction_runs WHERE revision_id=%s AND engine=%s AND params_hash LIKE %s AND status='ok' "
                            "AND (%s OR params_hash NOT LIKE '%%:nollm') LIMIT 1",
                            (rev["id"], ENGINE, PARAMS + ":%", llm is None)).fetchone()
        if done and not force:
            continue
        path = Path(rev["storage_uri"] or "")
        if not path.is_file():
            summary["skipped"].append({"revision_id": str(rev["id"]), "reason": "file not found"})
            continue
        try:
            rows, prov = locate_and_read(path, rev["doc_type"], llm, llm_off=llm_off, conn=conn, revision_id=rev["id"])
        except Exception as e:  # unreadable PDF: record nothing, say why
            summary["skipped"].append({"revision_id": str(rev["id"]), "reason": f"unreadable: {type(e).__name__}"})
            continue
        run = conn.execute(
            "INSERT INTO core.extraction_runs (revision_id, stage, engine, engine_version, params_hash, mode, host, device, finished_at) "
            "VALUES (%s,'stage2',%s,%s,%s,'live','local','cpu',now()) RETURNING id",
            (rev["id"], ENGINE, f"pymupdf {pymupdf.VersionBind}", f"{PARAMS}:{prov['located_by'] or 'none'}" + (":nollm" if llm is None else ""))).fetchone()["id"]
        if not rows:
            summary["unlocated"].append({"revision_id": str(rev["id"]), "doc_type": rev["doc_type"], "reason": prov.get("reason")})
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
            payload = {"engine": ENGINE, "mode": "live", "page_index": pi, "rows": items, "locator": prov}
            ps = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
            art = conn.execute(
                "INSERT INTO core.extracted_artifacts (run_id, revision_id, artifact_type, anchor, anchor_key, payload, payload_sha256) "
                "VALUES (%s,%s,'engine_output',%s,%s,%s,%s) RETURNING id",
                (run, rev["id"], json.dumps({"page": pi}), f"p{pi}", json.dumps(payload, default=str), ps)).fetchone()["id"]
            layer, _img, _ocr, _cov = load_pdf_page(path, pi, 72)
            for r in items:
                val = {"type": r["type"], "count": r["count"], "doc": rev["doc_type"], "table": r["table"], "row_no": r["row_no"]}
                if r.get("canon"):  # the locator's meaning for a label the fixed name list does not know
                    val["canon"] = r["canon"]
                cand = Candidate(fact_key=f"{CODE}.p{pi}.r{r['row_no']}", label=f"{CODE} {r['table']}", parameter_code=CODE,
                                 raw_value=json.dumps(val, ensure_ascii=False), bbox=r["bbox"])
                fr = reconcile_fact(cand.fact_key, layer, (ENGINE, r["needle"]))
                fr.value = cand.raw_value
                if cand.bbox is None and fr.evidence:
                    cand.bbox = fr.evidence[0]["bbox"]
                upsert_fact(conn, project_id, rev["id"], pi, pc["printed_page_label"], cand, fr, art)
                n += 1
        summary["facts"] += n
        summary["revisions"].append({"revision_id": str(rev["id"]), "doc_type": rev["doc_type"], "rows": n, "located_by": prov.get("located_by")})
    return summary
