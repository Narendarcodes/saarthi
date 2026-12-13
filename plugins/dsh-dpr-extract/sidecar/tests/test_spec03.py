"""Spec 03 AC3.6-3.9 against Postgres (skipped without HYPERION_TEST_DSN)."""
import os
import shutil

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("HYPERION_TEST_DSN"), reason="needs Postgres")


@pytest.fixture
def conn():
    import psycopg
    from psycopg.rows import dict_row
    from hyperion_extract import db
    c = psycopg.connect(os.environ["HYPERION_TEST_DSN"], row_factory=dict_row)
    db.migrate(c) if hasattr(db, "migrate") else None
    yield c
    c.rollback()
    c.close()


def _pdf(path, title):
    import pymupdf
    d = pymupdf.open()
    d.new_page().insert_text((72, 72), title)
    d.save(path)


def test_create_import_classify_and_gate(conn, tmp_path, monkeypatch):
    from hyperion_extract import project_setup as ps
    from hyperion_extract.tools import ToolError, run_tool
    monkeypatch.setenv("HYPERION_IMPORT_ROOT", str(tmp_path))
    folder = tmp_path / "dpr"; folder.mkdir()
    _pdf(folder / "vol1.pdf", "NH 999X  DETAILED PROJECT REPORT  MAIN REPORT  Volume I")
    _pdf(folder / "vol2.pdf", "NH 999X  TRAFFIC SURVEY REPORT  AADT counts")
    _pdf(folder / "misc.pdf", "Minutes of the meeting held with the consultant")
    import uuid
    pid = "T" + uuid.uuid4().hex[:8].upper()
    p = ps.create(conn, {"id": pid, "name": "Test corridor", "nh": "NH-999X", "state": "Gujarat", "from_km": 1, "to_km": 2})
    assert p["id"] == pid
    with pytest.raises(ps.SetupError):
        ps.create(conn, {"id": pid, "name": "dup"})
    with pytest.raises(ps.SetupError):
        ps.import_folder(conn, {"project": pid, "folder": "/etc"})
    out = ps.import_folder(conn, {"project": pid, "folder": str(folder)})
    by = {d["file"]: d for d in out["documents"]}
    assert by["vol1.pdf"]["doc_type"] == "main_report" and by["vol2.pdf"]["doc_type"] == "traffic_report"
    assert by["misc.pdf"]["status"] == "needs_officer"
    c = out["completeness"]
    assert not c["complete"] and "1 document needs your check" in c["reasons"]
    with pytest.raises(ps.SetupError):
        ps.require_complete(conn, pid)
    r = ps.set_doc_type(conn, {"project": pid, "revision_id": by["misc.pdf"]["revision_id"], "doc_type": "other", "reviewer": "Test"})
    assert r["from"] == "other" and r["completeness"]["complete"]
    log = conn.execute("SELECT corrected_value FROM validation.review_decisions WHERE target_type='document' AND target_id=%s",
                       (by["misc.pdf"]["revision_id"],)).fetchone()
    assert log["corrected_value"]["to"] == "other"
    with pytest.raises(ps.SetupError):
        ps.set_doc_type(conn, {"project": pid, "revision_id": by["misc.pdf"]["revision_id"], "doc_type": "banana"})


def test_project_id_from_nh():
    from hyperion_extract.project_setup import project_id_for
    assert project_id_for("x", "NH-753B") == "NH753B"
