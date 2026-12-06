"""Live import takes model names only from the run's own output (synthetic run folder, no GPU, synthetic data only).
The unit tests always run; the catalog round trip needs HYPERION_TEST_DSN (Postgres + pgvector) like test_db_e2e."""
import hashlib
import json
import os
import uuid

import numpy as np
import psycopg
import pytest

from dbfixtures import make_dpr
from hyperion_extract import db, registry, tools as T
from hyperion_extract.embed import HashingEmbedder
from hyperion_extract.live_import import NOT_RECORDED, embedding_model, import_run, recorded

DSN = os.environ.get("HYPERION_TEST_DSN")
PID = "LIVE-PRJ"
VLM = "example-org/vision-model-test"      # synthetic ids: the importer must echo whatever the run wrote
LAYOUT = "layout-engine-test"
EMB = "example-org/embedder-test"


def test_recorded_keeps_values_and_drops_blanks():
    assert recorded("  x/y ") == "x/y"
    assert recorded(None) is None and recorded("") is None and recorded("  ") is None


def test_embedding_model_comes_from_the_manifest_only():
    man = {"models": {"embeddings": {"id": f"{EMB} (weights from /tmp/somewhere)", "dims": 768, "prompts": {"query": "q: "}}}}
    em = embedding_model(man)
    assert em == {"id": EMB, "name": EMB, "revision": NOT_RECORDED, "dims": 768, "prompts": {"query": "q: "}}
    man["models"]["embeddings"]["revision"] = "abc123"
    assert embedding_model(man)["id"] == f"{EMB}@abc123"
    assert embedding_model({"models": {"embeddings": {"id": EMB}}}, vec_dims=768)["dims"] == 768  # from the vectors, not a default
    assert embedding_model({"models": {"embeddings": {"dims": 768}}}) is None
    assert embedding_model({}) is None


def test_importer_has_no_built_in_model_names():
    from hyperion_extract import live_import
    src = open(live_import.__file__, encoding="utf-8").read().lower()
    for name in ("qwen", "gemma", "vl-"):  # model families the importer used to hard-code
        assert name not in src, name


@pytest.fixture(scope="module")
def conn():
    if not DSN:
        pytest.skip("HYPERION_TEST_DSN not set")
    name = "hyp_live_" + uuid.uuid4().hex[:8]
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    c = db.connect(psycopg.conninfo.make_conninfo(DSN, dbname=name))
    db.migrate(c)
    yield c
    c.close()
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE {name} WITH (FORCE)")


def _project(conn, tmp_path, pid):
    pdf = make_dpr(tmp_path / f"{pid}-pavement.pdf", "pavement", {"MCV": "1.20"}, "0.40", {"MCV": "4.0"}, "22 Apr 2026", extra=["Design MSA 31.42"])
    r = registry.register_document(conn, pid, pdf, "pavement_report")
    registry.ingest_revision(conn, r["revision_id"], embedder=HashingEmbedder())
    conn.commit()
    sha = conn.execute("SELECT sha256 FROM core.document_revisions WHERE id=%s", (r["revision_id"],)).fetchone()["sha256"]
    return pdf, sha


def _run_dir(conn, tmp_path, pdf, sha, models, fact_model=None):
    d = tmp_path / ("run-" + uuid.uuid4().hex[:6])
    d.mkdir()
    man = {"pipeline_version": "test-1", "dry_run": False, "device": "cpu", "cpu_count": 2, "gpu": [], "host": "test-host",
           "models": models, "documents": [{"file": pdf.name, "sha256": sha, "pages": 1}]}
    (d / "run_manifest.json").write_text(json.dumps(man))
    (d / "page_classes.jsonl").write_text(json.dumps({"source_sha256": sha, "page_index": 0, "docling_tables": 1}) + "\n")
    (d / "drawings.jsonl").write_text(json.dumps({"source_sha256": sha, "page_index": 0, "kind": "plan", "parsed": None, "ok": False}) + "\n")
    fact = {"source_sha256": sha, "page_index": 0, "fact_key": "p.msa", "label": "Design MSA", "code": "pavement.design_msa",
            "raw_value": "31.42", "kind": "value", "stage": "vlm_targeted"}
    if fact_model:
        fact["model"] = fact_model
    (d / "facts.jsonl").write_text(json.dumps(fact) + "\n")
    texts = [r["text"] for r in conn.execute("SELECT text FROM core.evidence_chunks WHERE is_active").fetchall()]
    rng = np.random.default_rng(0)
    vec = rng.standard_normal((len(texts), 768)).astype("float32")
    np.savez_compressed(d / "embeddings.npz", chunk_sha=np.array([hashlib.sha256(t.encode()).hexdigest() for t in texts]), chunk_vec=vec)
    return d


def test_catalog_shows_only_the_models_the_run_recorded(conn, tmp_path):
    pdf, sha = _project(conn, tmp_path, PID)
    models = {"vlm": {"id": VLM, "revision": "rev-1"}, "layout_ocr_tables": {"engine": LAYOUT, "version": "9.9"},
              "embeddings": {"id": f"{EMB} (weights from /tmp/x)", "dims": 768}}
    out = import_run(conn, PID, _run_dir(conn, tmp_path, pdf, sha, models))
    assert out["facts"] == 1 and out["drawings"] == 1 and out["embeddings"]["evidence"]["stored"] > 0
    cat = T.run_tool(conn, "dpr_catalog", {"project": PID})
    live = {r["engine"] for r in cat["extraction"]["runs"] if r["mode"] == "live"}
    assert live == {"page-classifier", LAYOUT, VLM}
    assert [m["id"] for m in cat["embedding_models"] if not m["is_mock"]] == [EMB]
    fact = conn.execute("SELECT engine FROM core.engineering_facts WHERE fact_key='p.msa' AND is_active").fetchone()
    assert fact["engine"] == VLM


def test_missing_models_are_not_recorded_never_guessed(conn, tmp_path):
    pid = PID + "-2"
    pdf, sha = _project(conn, tmp_path, pid)
    before = {m["id"] for m in conn.execute("SELECT id FROM core.embedding_models").fetchall()}
    out = import_run(conn, pid, _run_dir(conn, tmp_path, pdf, sha, {"vlm": {"id": None}}))
    assert out["embeddings"] == {"skipped": "run_manifest.json records no embedding model"}
    assert {m["id"] for m in conn.execute("SELECT id FROM core.embedding_models").fetchall()} == before
    live = {r["engine"] for r in T.run_tool(conn, "dpr_catalog", {"project": pid})["extraction"]["runs"] if r["mode"] == "live"}
    assert live == {"page-classifier", NOT_RECORDED}  # no layout engine recorded -> no stage2 row at all


def test_a_fact_keeps_the_model_it_was_extracted_with(conn, tmp_path):
    pid = PID + "-3"
    pdf, sha = _project(conn, tmp_path, pid)
    import_run(conn, pid, _run_dir(conn, tmp_path, pdf, sha, {"vlm": {"id": VLM}}, fact_model="example-org/other-model"))
    live = {r["engine"] for r in T.run_tool(conn, "dpr_catalog", {"project": pid})["extraction"]["runs"] if r["mode"] == "live"}
    assert live == {"page-classifier", VLM, "example-org/other-model"}
