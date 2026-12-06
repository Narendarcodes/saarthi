"""A4g-minimal: sequential model lifecycle. One engine at a time, loaded, used for all its pages, unloaded.

VRAM release is checked with NVML when available. Without a GPU the check is recorded as
``unavailable`` (never as passed). Measured VRAM acceptance is a deferred hardware task.
"""
from __future__ import annotations

import json
import platform

from .adapters import ADAPTERS, LiveInferenceUnavailable
from .db import lineage_event
from .reconcile import reconcile_fact
from .textlayer import check_health, load_pdf_page
import hashlib
from pathlib import Path


def _nvml_used_mb():
    try:
        import pynvml  # type: ignore
        pynvml.nvmlInit()
        h = pynvml.nvmlDeviceGetHandleByIndex(0)
        return pynvml.nvmlDeviceGetMemoryInfo(h).used // (1 << 20)
    except Exception:
        return None


def run_engines(conn, revision_id, adapters: list, dpi: int = 100) -> dict:
    """Run each adapter over the pages that need it; persist runs + artifacts; reconcile into facts."""
    rev = conn.execute("SELECT r.*, d.project_id FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id WHERE r.id=%s",
                       (revision_id,)).fetchone()
    pages = conn.execute("SELECT pdf_page_index, class, needs_engine, printed_page_label FROM core.page_classifications WHERE revision_id=%s ORDER BY 1",
                         (revision_id,)).fetchall()
    outputs: dict[int, list] = {}
    summary = {"runs": [], "facts": 0}
    for ad in adapters:  # sequential: never two models resident
        before = _nvml_used_mb()
        run = conn.execute(
            "INSERT INTO core.extraction_runs (revision_id, stage, engine, engine_version, params_hash, mode, host, device) "
            "VALUES (%s,'stage3',%s,%s,%s,%s,%s,%s) RETURNING id",
            (revision_id, ad.name, ad.engine_version, ("replay:" if ad.backend == "replay" else ad.backend + ":") + ad.params_hash(),
             ad.backend, platform.node(), "gpu" if before is not None else "none")).fetchone()
        try:
            ad.load()
            for p in pages:
                if ad.name not in p["needs_engine"] and ad.backend != "mock":
                    continue
                out = ad.infer(rev["sha256"], p["pdf_page_index"])
                payload = out.payload()
                ps = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
                art = conn.execute(
                    "INSERT INTO core.extracted_artifacts (run_id, revision_id, artifact_type, anchor, anchor_key, payload, payload_sha256) "
                    "VALUES (%s,%s,'engine_output',%s,%s,%s,%s) RETURNING id",
                    (run["id"], revision_id, json.dumps({"page": p["pdf_page_index"]}), f"p{p['pdf_page_index']}", json.dumps(payload), ps)).fetchone()
                outputs.setdefault(p["pdf_page_index"], []).append((ad.name, out, art["id"]))
            status, err = "ok", None
        except LiveInferenceUnavailable as e:
            status, err = "skipped", str(e)
        finally:
            ad.unload()
        after = _nvml_used_mb()
        vram_check = "unavailable" if after is None else ("released" if before is not None and after <= before + 64 else "not_released")
        conn.execute("UPDATE core.extraction_runs SET status=%s, error=%s, finished_at=now(), vram_check=%s, vram_released=%s WHERE id=%s",
                     (status, err, vram_check, None if after is None else vram_check == "released", run["id"]))
        lineage_event(conn, rev["project_id"], "extraction_run", "extraction_run", run["id"], [revision_id], {"engine": ad.name, "mode": ad.backend, "status": status})
        summary["runs"].append({"engine": ad.name, "mode": ad.backend, "status": status, "vram_check": vram_check, "error": err})
    # reconcile per fact_key across engines (primary = first adapter that produced it)
    path = Path(rev["storage_uri"])
    for page_index, outs in outputs.items():
        layer, img, ocr, cover = load_pdf_page(path, page_index, dpi, page_id=f"{rev['sha256'][:12]}-p{page_index}")
        check_health(layer, img, ocr, cover)
        keys: dict[str, list] = {}
        for eng, out, art_id in outs:
            for c in out.candidates:
                keys.setdefault(c.fact_key, []).append((eng, c, art_id))
        label = next(p["printed_page_label"] for p in pages if p["pdf_page_index"] == page_index)
        for key, cands in keys.items():
            prim = (cands[0][0], cands[0][1].raw_value)
            fb = (cands[1][0], cands[1][1].raw_value) if len(cands) > 1 else None
            fr = reconcile_fact(key, layer, prim, fb) if fb else reconcile_fact(key, layer, prim)
            from .facts import upsert_fact
            c0 = cands[0][1]
            src_art = next((a for e, c, a in cands if e == fr.engine), cands[0][2])
            upsert_fact(conn, rev["project_id"], revision_id, page_index, label, c0, fr, src_art)
            summary["facts"] += 1
    conn.commit()
    return summary
