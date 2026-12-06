"""Replay importer: load reviewed facts from a benchmark package into core.engineering_facts.

The package (zip or directory, path given at runtime, never in git) has the layout of the
NH-753B OCR benchmark package:

* ``selected_pages.csv``      sample_id, source_file, source_sha256, pdf_page_index_1based, printed_page_label, ...
* ``<sample_id>.json``        per-page review: {"page_id", "key_facts": [{"id", "location", "value", ...}]}
* ``transcriptions/<sample_id>.tsv``  optional full-table transcriptions (tab separated, '#' comments, header row)

Which reviewed fact feeds which canonical parameter is a *replay map* (JSON, also given at runtime):

    {"version": 1,
     "facts":  [{"page": "XX_p001", "fact": "f03", "code": "traffic.vdf.lcv", "label": "VDF LCV", "unit": null}],
     "tables": [{"pages": ["XX_p001"], "code": "tcs.row", "key": "sr",
                 "columns": {"sr": "Sr. No.", "from": "From", "to": "To", "length": "Length (m)", "tcs_id": "TCS No."}}]}

Every fact is re-checked against the text layer of the registered source PDF (matched by SHA-256)
through the normal reconcile step, so a reviewed value that is not on the page is stored as a
conflict, never as verified. Pages whose source PDF is not registered are skipped and reported.
The run is recorded as an extraction run with mode ``replay`` (engine ``benchmark-review``).
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import platform
import tempfile
import zipfile
from pathlib import Path

from .adapters import Candidate
from .db import lineage_event
from .facts import upsert_fact
from .reconcile import reconcile_fact
from .textlayer import load_pdf_page

ENGINE = "benchmark-review"
ENGINE_VERSION = "replay/1"


class PackageError(ValueError):
    pass


def open_package(path: str | Path) -> tuple[Path, tempfile.TemporaryDirectory | None]:
    """Return a directory for the package; a zip is extracted to a temp dir (caller keeps the handle)."""
    p = Path(path)
    if p.is_dir():
        return p, None
    if p.is_file() and zipfile.is_zipfile(p):
        tmp = tempfile.TemporaryDirectory(prefix="hyperion-replay-")
        with zipfile.ZipFile(p) as z:
            for n in z.namelist():
                if n.startswith("/") or ".." in Path(n).parts:
                    raise PackageError(f"unsafe path in zip: {n}")
            z.extractall(tmp.name)
        return Path(tmp.name), tmp
    raise PackageError(f"not a package directory or zip: {p}")


def _find_one(root: Path, name: str) -> Path:
    hits = sorted(root.rglob(name))
    if not hits:
        raise PackageError(f"{name} not found in package")
    return hits[0]


def read_package(root: Path) -> dict:
    """Pages (from selected_pages.csv), reviews (by page id) and transcriptions (by page id)."""
    pages = {}
    with _find_one(root, "selected_pages.csv").open(encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            pages[r["sample_id"]] = {"source_file": r["source_file"], "sha256": r["source_sha256"].strip().lower(),
                                     "page_index": int(r["pdf_page_index_1based"]) - 1,
                                     "printed_label": None if r.get("printed_page_label") in (None, "", "unknown") else r["printed_page_label"]}
    reviews, tables = {}, {}
    for f in root.rglob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        if isinstance(d, dict) and "key_facts" in d and d.get("page_id"):
            reviews[d["page_id"]] = d
    for f in root.rglob("transcriptions/*.tsv"):
        lines = [ln for ln in f.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]
        if lines:
            rows = list(csv.reader(io.StringIO("\n".join(lines)), delimiter="\t"))
            tables[f.stem] = [dict(zip(rows[0], r)) for r in rows[1:]]
    return {"pages": pages, "reviews": reviews, "tables": tables}


def _revision(conn, project_id, sha):
    return conn.execute("SELECT r.id, r.storage_uri FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id "
                        "WHERE d.project_id=%s AND r.sha256=%s AND r.superseded_by IS NULL", (project_id, sha)).fetchone()


def plan(pkg: dict, rmap: dict) -> dict[str, list[tuple[Candidate, str]]]:
    """page_id -> [(candidate, search text)] from the map. Raises on map entries the package lacks."""
    out: dict[str, list] = {}
    for m in rmap.get("facts", []):
        rev = pkg["reviews"].get(m["page"])
        if rev is None:
            raise PackageError(f"map: page {m['page']} has no review JSON")
        kf = next((k for k in rev["key_facts"] if k["id"] == m["fact"]), None)
        if kf is None:
            raise PackageError(f"map: fact {m['page']}/{m['fact']} not in review")
        val = str(kf["value"])
        cand = Candidate(fact_key=m.get("fact_key", m["code"]), label=m.get("label", kf.get("location", m["code"])),
                         parameter_code=m["code"], raw_value=val, raw_unit=m.get("unit"),
                         extra={"review_page": m["page"], "review_fact": m["fact"], "location": kf.get("location")})
        out.setdefault(m["page"], []).append((cand, m.get("search", val)))
    for t in rmap.get("tables", []):
        cols, key = t["columns"], t.get("key", "sr")
        for page in t["pages"]:
            rows = pkg["tables"].get(page)
            if rows is None:
                raise PackageError(f"map: page {page} has no transcription")
            for r in rows:
                val = {k: (r.get(c) or "").strip() for k, c in cols.items()}
                if not val.get(key):
                    continue
                cand = Candidate(fact_key=f"{t['code']}.{val[key]}", label=f"{t['code']} {val[key]}", parameter_code=t["code"],
                                 raw_value=json.dumps(val, ensure_ascii=False), extra={"review_page": page, "table": True})
                cand.extra["row_tokens"] = [v for k, v in val.items() if k != "description" and v]
                out.setdefault(page, []).append((cand, val.get(t.get("search_col", "from")) or val[key]))
    return out


def row_bbox(page, tokens: list[str]) -> list[float] | None:
    """Normalised bbox of the text line that carries the most of a table row's tokens (top-left origin).

    The first text hit of a chainage is often the previous row's To value, so a row is located by
    the line holding its own cells together, not by its first token alone."""
    want = {t.strip() for t in tokens if t and t.strip()}
    lines: dict[tuple, list] = {}
    for x0, y0, x1, y1, w, *_ in page.get_text("words"):  # a table row = words sharing a baseline band
        lines.setdefault(round((y0 + y1) / 5), []).append((x0, y0, x1, y1, w))
    best, score = None, 1
    for ws in lines.values():
        hit = want & {w[4] for w in ws}
        if len(hit) > score:
            best, score = [w for w in ws if w[4] in want], len(hit)
    if not best:
        return None
    W, H = page.rect.width, page.rect.height
    return [round(min(w[0] for w in best) / W, 5), round(min(w[1] for w in best) / H, 5),
            round(max(w[2] for w in best) / W, 5), round(max(w[3] for w in best) / H, 5)]


def import_package(conn, project_id: str, package: str | Path, map_path: str | Path, dpi: int = 72) -> dict:
    root, tmp = open_package(package)
    try:
        pkg = read_package(root)
        rmap = json.loads(Path(map_path).read_text(encoding="utf-8"))
        todo = plan(pkg, rmap)
        params = hashlib.sha256(json.dumps(rmap, sort_keys=True).encode()).hexdigest()[:16]
        summary = {"facts": 0, "by_status": {}, "skipped_pages": [], "pages": 0}
        runs: dict[str, str] = {}
        for page_id, items in sorted(todo.items()):
            meta = pkg["pages"].get(page_id)
            if meta is None:
                summary["skipped_pages"].append({"page": page_id, "reason": "not in selected_pages.csv"})
                continue
            rev = _revision(conn, project_id, meta["sha256"])
            if rev is None:
                summary["skipped_pages"].append({"page": page_id, "reason": f"source not registered: {meta['source_file']}"})
                continue
            pc = conn.execute("SELECT printed_page_label FROM core.page_classifications WHERE revision_id=%s AND pdf_page_index=%s",
                              (rev["id"], meta["page_index"])).fetchone()
            if pc is None:
                summary["skipped_pages"].append({"page": page_id, "reason": "page not ingested"})
                continue
            label = meta["printed_label"] or pc["printed_page_label"]
            if rev["id"] not in runs:
                runs[rev["id"]] = conn.execute(
                    "INSERT INTO core.extraction_runs (revision_id, stage, engine, engine_version, params_hash, mode, host, device, vram_check) "
                    "VALUES (%s,'stage3',%s,%s,%s,'replay',%s,'none','unavailable') RETURNING id",
                    (rev["id"], ENGINE, ENGINE_VERSION, "replay:" + params, platform.node())).fetchone()["id"]
                lineage_event(conn, project_id, "extraction_run", "extraction_run", runs[rev["id"]], [rev["id"]], {"engine": ENGINE, "mode": "replay"})
            payload = {"engine": ENGINE, "mode": "replay", "page_index": meta["page_index"], "source": page_id,
                       "candidates": [{"fact_key": c.fact_key, "parameter_code": c.parameter_code, "raw_value": c.raw_value} for c, _ in items]}
            ps = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
            art = conn.execute(
                "INSERT INTO core.extracted_artifacts (run_id, revision_id, artifact_type, anchor, anchor_key, payload, payload_sha256) "
                "VALUES (%s,%s,'engine_output',%s,%s,%s,%s) RETURNING id",
                (runs[rev["id"]], rev["id"], json.dumps({"page": meta["page_index"]}), f"p{meta['page_index']}", json.dumps(payload), ps)).fetchone()["id"]
            layer, _img, _ocr, _cover = load_pdf_page(Path(rev["storage_uri"]), meta["page_index"], dpi, page_id=page_id)
            summary["pages"] += 1
            pdf_page = None
            for cand, needle in items:
                if cand.extra.get("row_tokens"):
                    if pdf_page is None:
                        import pymupdf
                        pdf_page = pymupdf.open(str(rev["storage_uri"]))[meta["page_index"]]
                    cand.bbox = row_bbox(pdf_page, cand.extra["row_tokens"])
                fr = reconcile_fact(cand.fact_key, layer, (ENGINE, needle))
                fr.value = cand.raw_value  # keep the full reviewed value (table rows are JSON)
                if cand.bbox is None and fr.evidence:
                    cand.bbox = fr.evidence[0]["bbox"]
                upsert_fact(conn, project_id, rev["id"], meta["page_index"], label, cand, fr, art)
                summary["facts"] += 1
                summary["by_status"][fr.status] = summary["by_status"].get(fr.status, 0) + 1
        conn.commit()
        return summary
    finally:
        if tmp is not None:
            tmp.cleanup()
