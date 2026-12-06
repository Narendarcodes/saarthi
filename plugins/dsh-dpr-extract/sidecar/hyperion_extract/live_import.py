"""Import a GPU pipeline run (pipeline/hyperion_gpu_pipeline.py) as LIVE extraction runs.

The run folder (outside git) holds run_manifest.json, facts.jsonl, page_classes.jsonl, drawings.jsonl,
vlm_calls.jsonl and embeddings.npz. Every document is matched to a registered revision by SHA-256.
Per revision this records extraction runs with mode='live' and the engine, model revision and GPU
from the manifest, one engine_output artifact per page (the model's raw answer is kept), and facts
re-checked against the local text layer by the normal reconcile step, so a model value that is not
printed on the page is stored as a conflict, never as verified. Page classifications and drawing
understanding are stored as artifacts. Chunk embeddings are matched to local chunks by text SHA-256.

Model names come only from what the run itself wrote (run_manifest.json "models", or a record's own
"model" field). Nothing here names a model: a stage whose model the run did not record is stored as
NOT_RECORDED (VLM facts and drawings), or not stored at all (layout engine, embeddings), never guessed.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from .adapters import Candidate
from .db import lineage_event
from .facts import upsert_fact
from .reconcile import reconcile_fact
from .replay import row_bbox
from .textlayer import load_pdf_page

NOT_RECORDED = "not recorded"


def recorded(v) -> str | None:
    """A model field exactly as the run wrote it, or None when the run left it out or empty."""
    s = str(v).strip() if v is not None else ""
    return s or None


def embedding_model(man: dict, vec_dims: int | None = None) -> dict | None:
    """The embedding model the run recorded, as a core.embedding_models row, or None if it recorded none.

    The pipeline writes ids like "<repo id> (weights from <local dir>)"; the local dir is dropped so the
    row names the model, not the machine it ran on. dims come from the manifest, else from the vectors."""
    e = ((man.get("models") or {}).get("embeddings")) or {}
    raw = recorded(e.get("id"))
    if raw is None:
        return None
    name = raw.split(" (weights from ", 1)[0].strip() or raw
    rev = recorded(e.get("revision"))
    return {"id": f"{name}@{rev}" if rev else name, "name": name, "revision": rev or NOT_RECORDED,
            "dims": int(e.get("dims") or vec_dims or 0), "prompts": e.get("prompts") or {}}


def _jsonl(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()] if p.exists() else []


def _rev(conn, project_id, sha):
    return conn.execute("SELECT r.id, r.storage_uri FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id "
                        "WHERE d.project_id=%s AND r.sha256=%s AND r.superseded_by IS NULL", (project_id, sha)).fetchone()


def _artifact(conn, run_id, rev_id, kind, page_index, payload):
    ps = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    return conn.execute(
        "INSERT INTO core.extracted_artifacts (run_id, revision_id, artifact_type, anchor, anchor_key, payload, payload_sha256) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (revision_id, artifact_type, anchor_key, run_id) DO UPDATE SET payload=EXCLUDED.payload RETURNING id",
        (run_id, rev_id, kind, json.dumps({"page": page_index}), f"p{page_index}", json.dumps(payload, default=str), ps)).fetchone()["id"]


def import_run(conn, project_id: str, run_dir: str | Path, embed_model_id: str | None = None) -> dict:
    d = Path(run_dir)
    man = json.loads((d / "run_manifest.json").read_text())
    if man.get("dry_run"):
        raise ValueError("refusing to import a dry run as live")
    facts, pages, drawings, calls = (_jsonl(d / n) for n in ("facts.jsonl", "page_classes.jsonl", "drawings.jsonl", "vlm_calls.jsonl"))
    params = "live:" + hashlib.sha256(json.dumps(man, sort_keys=True).encode()).hexdigest()[:16]
    device = ", ".join(man.get("gpu") or []) or ("cpu (%s cores)" % man.get("cpu_count") if man.get("device") == "cpu" else "unknown")
    host = man.get("host") or "remote"
    models = man.get("models") or {}
    vlm, lay = models.get("vlm") or {}, models.get("layout_ocr_tables") or {}
    vlm_id, vlm_rev = recorded(vlm.get("id")), recorded(vlm.get("revision"))
    lay_engine = recorded(lay.get("engine"))
    out = {"runs": 0, "facts": 0, "by_status": {}, "page_classes": 0, "drawings": 0, "skipped_docs": [], "embeddings": {}}
    runs: dict[tuple, str] = {}

    def run_for(rev_id, stage, engine, version, model_rev):
        k = (rev_id, stage, engine)
        if k not in runs:
            runs[k] = conn.execute(
                "INSERT INTO core.extraction_runs (revision_id, stage, engine, engine_version, model_revision, params_hash, mode, host, device, vram_check, finished_at) "
                "VALUES (%s,%s,%s,%s,%s,%s,'live',%s,%s,'remote_host',now()) RETURNING id",
                (rev_id, stage, engine, version, model_rev, params, host, device)).fetchone()["id"]
            lineage_event(conn, project_id, "extraction_run", "extraction_run", runs[k], [rev_id],
                          {"engine": engine, "mode": "live", "model_revision": model_rev, "device": device, "pipeline": man.get("pipeline_version")})
            out["runs"] += 1
        return runs[k]

    revs = {}
    for doc in man.get("documents", []):
        r = _rev(conn, project_id, doc["sha256"])
        if r is None:
            out["skipped_docs"].append(doc["file"])
        else:
            revs[doc["sha256"]] = r

    # page classifications (stage 1) and Docling layout/table counts (stage 2)
    for pc in pages:
        r = revs.get(pc["source_sha256"])
        if not r:
            continue
        rid = run_for(r["id"], "stage1", "page-classifier", man["pipeline_version"], None)
        _artifact(conn, rid, r["id"], "page_class", pc["page_index"], pc)
        out["page_classes"] += 1
        if pc.get("docling_tables") and lay_engine:
            run_for(r["id"], "stage2", lay_engine, recorded(lay.get("version")) or NOT_RECORDED, recorded(lay.get("docling_ibm_models")))

    # drawing understanding (stage 3, VLM)
    for dr in drawings:
        r = revs.get(dr["source_sha256"])
        if not r:
            continue
        model = recorded(dr.get("model")) or vlm_id or NOT_RECORDED
        rid = run_for(r["id"], "stage3", model, model, vlm_rev)
        _artifact(conn, rid, r["id"], "drawing_understanding", dr["page_index"], dr)
        out["drawings"] += 1

    # facts (stage 3, VLM targeted), reconciled against the local text layer
    raw_by_page = {}
    for c in calls:
        raw_by_page.setdefault((c["source_sha256"], c["page_index"]), []).append({"kind": c["kind"], "raw": c["raw"], "seconds": c.get("seconds")})
    import pymupdf
    for f in facts:
        r = revs.get(f["source_sha256"])
        if not r:
            continue
        pi = int(f["page_index"])
        pc = conn.execute("SELECT printed_page_label FROM core.page_classifications WHERE revision_id=%s AND pdf_page_index=%s", (r["id"], pi)).fetchone()
        if pc is None:
            continue
        model = recorded(f.get("model")) or vlm_id or NOT_RECORDED
        model_rev = recorded(f.get("model_revision")) or vlm_rev
        rid = run_for(r["id"], "stage3", model, model, model_rev)
        art = _artifact(conn, rid, r["id"], "engine_output", pi, {"engine": model, "mode": "live", "model": model, "model_revision": model_rev,
                                                               "device": device, "calls": raw_by_page.get((f["source_sha256"], pi), [])})
        cand = Candidate(fact_key=f["fact_key"], label=f["label"], parameter_code=f["code"], raw_value=f["raw_value"],
                         raw_unit=f.get("unit"), bbox=f.get("bbox"), extra={"stage": f.get("stage")})
        layer, _img, _ocr, _cov = load_pdf_page(Path(r["storage_uri"]), pi, 72)
        if f["kind"] == "table_row":
            val = json.loads(f["raw_value"])
            needle = val.get("from") or next((v for v in f.get("row_tokens") or [] if v), None)
            toks = f.get("row_tokens") or []
            if toks:
                cand.bbox = row_bbox(pymupdf.open(str(r["storage_uri"]))[pi], toks) or cand.bbox
        else:
            needle = f["raw_value"]
        fr = reconcile_fact(cand.fact_key, layer, (model, needle))
        fr.value = f["raw_value"]
        fr.engine = model
        if cand.bbox is None and fr.evidence:
            cand.bbox = fr.evidence[0]["bbox"]
        upsert_fact(conn, project_id, r["id"], pi, pc["printed_page_label"], cand, fr, art)
        out["facts"] += 1
        out["by_status"][fr.status] = out["by_status"].get(fr.status, 0) + 1

    # embeddings computed on the GPU, keyed by chunk text SHA-256
    npz = d / "embeddings.npz"
    if npz.exists():
        import numpy as np
        z = np.load(npz, allow_pickle=False)
        cv = z["chunk_vec"]
        em = embedding_model(man, int(cv.shape[1]) if cv.ndim == 2 and cv.shape[0] else None)
        if embed_model_id:  # explicit caller override; still never a built-in name
            em = {**(em or {"name": embed_model_id, "revision": NOT_RECORDED, "dims": int(cv.shape[1]) if cv.ndim == 2 else 0, "prompts": {}}),
                  "id": embed_model_id}
        if em is None:
            out["embeddings"] = {"skipped": "run_manifest.json records no embedding model"}
        else:
            conn.execute("INSERT INTO core.embedding_models (id, name, revision, dims, prompt_template, dtype, is_mock) VALUES (%s,%s,%s,%s,%s,'float32',false) "
                         "ON CONFLICT (id) DO NOTHING",
                         (em["id"], em["name"], em["revision"], em["dims"], json.dumps(em["prompts"])))
            vec = {s: v for s, v in zip(z["chunk_sha"].tolist(), z["chunk_vec"])}
            for corpus, chunks, table in (("evidence", "core.evidence_chunks", "core.evidence_embeddings"), ("standards", "standards.chunks", "standards.embeddings")):
                n = miss = 0
                for row in conn.execute(f"SELECT id, text FROM {chunks} WHERE is_active").fetchall():
                    v = vec.get(hashlib.sha256(row["text"].encode()).hexdigest())
                    if v is None:
                        miss += 1; continue
                    conn.execute(f"INSERT INTO {table} (chunk_id, model_id, embedding) VALUES (%s,%s,%s::vector) ON CONFLICT DO NOTHING",
                                 (row["id"], em["id"], "[" + ",".join(f"{float(x):.6f}" for x in v) + "]"))
                    n += 1
                out["embeddings"][corpus] = {"stored": n, "missing": miss}
    conn.commit()
    return out
