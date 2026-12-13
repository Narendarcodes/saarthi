"""Owner 13 Dec 2026: the BOQ cost workbook is a registered project document (catalog) and the BOQ tools read it
through that entry. Synthetic workbook, no NHAI data. DB tests skip without HYPERION_TEST_DSN."""
import os
import uuid

import pytest

openpyxl = pytest.importorskip("openpyxl")
pytestmark = pytest.mark.skipif(not os.environ.get("HYPERION_TEST_DSN"), reason="needs Postgres")


@pytest.fixture
def conn():
    import psycopg
    from psycopg.rows import dict_row
    c = psycopg.connect(os.environ["HYPERION_TEST_DSN"], row_factory=dict_row)
    yield c
    c.rollback()
    c.close()


def _workbook(path, sheets=3):
    wb = openpyxl.Workbook()
    wb.active.title = "RECAP (EPC)"
    wb.active["A1"] = f"synthetic {uuid.uuid4()}"  # unique bytes -> unique sha256 in a shared test DB
    for i in range(1, sheets):
        wb.create_sheet(f"Abs-{i}")
    wb.save(path)
    return path


def _project(conn):
    from hyperion_extract import registry
    pid = f"TBOQ{uuid.uuid4().hex[:8].upper()}"
    registry.ensure_project(conn, pid)
    return pid


def test_register_is_idempotent_on_hash_and_shows_in_catalog(conn, tmp_path):
    from hyperion_extract import registry, tools
    pid = _project(conn)
    wb = _workbook(tmp_path / "Cost Estimate - Road works (R4).xlsx", sheets=4)
    a = registry.register_cost_workbook(conn, pid, wb)
    b = registry.register_cost_workbook(conn, pid, wb)  # restart / project load / re-ingest: same revision, nothing new
    assert a["new"] is True and b["new"] is False and a["id"] == b["id"]
    assert (a["doc_type"], a["format"], a["revision_label"], a["page_count"], a["processing_status"]) == ("cost_estimate", "xlsx", "R0", 4, "registered")
    assert len(a["sha256"]) == 64
    n = conn.execute("SELECT count(*) n FROM core.document_revisions dr JOIN core.source_documents sd ON sd.id=dr.source_document_id "
                     "WHERE sd.project_id=%s", (pid,)).fetchone()["n"]
    assert n == 1
    docs = tools.dpr_catalog(conn, {"project": pid}, None)["documents"]
    assert [(d["id"], d["doc_type"], d["format"], d["page_count"]) for d in docs] == [(str(a["id"]), "cost_estimate", "xlsx", 4)]
    # the BOQ checks read this file -> the revision reads as ingested
    c = registry.register_cost_workbook(conn, pid, wb, checked_sha=a["sha256"])
    assert c["processing_status"] == "ingested"


def test_new_bytes_same_name_supersede_as_next_revision(conn, tmp_path):
    from hyperion_extract import registry
    pid = _project(conn)
    p = tmp_path / "Cost Estimate.xlsx"
    r0 = registry.register_cost_workbook(conn, pid, _workbook(p))
    r1 = registry.register_cost_workbook(conn, pid, _workbook(p))
    assert (r0["revision_label"], r1["revision_label"]) == ("R0", "R1")
    assert str(registry.cost_workbook(conn, pid)["id"]) == str(r1["id"])


def test_boq_tools_resolve_through_catalog_then_path(conn, tmp_path):
    from hyperion_extract import registry, tools
    pid = _project(conn)
    fallback = _workbook(tmp_path / "fallback.xlsx")
    with pytest.raises(tools.ToolError, match="no cost workbook"):
        tools._boq_workbook(conn, pid, None)
    src, doc = tools._boq_workbook(conn, pid, str(fallback))
    assert src == fallback and doc is None  # catalog empty -> the configured path
    moved = tmp_path / "registered"
    moved.mkdir()
    reg = _workbook(moved / "Cost Estimate.xlsx")
    registry.register_cost_workbook(conn, pid, reg)
    src, doc = tools._boq_workbook(conn, pid, str(fallback))
    assert src == reg.resolve() and doc is not None  # catalog entry wins over the path
    reg.unlink()
    src, doc = tools._boq_workbook(conn, pid, str(fallback))
    assert src == fallback  # registered file gone -> fall back to the path


def test_officer_type_kept_and_other_project_refused(conn, tmp_path):
    from hyperion_extract import registry
    pid, other = _project(conn), _project(conn)
    wb = _workbook(tmp_path / "Estimate.xlsx")
    a = registry.register_cost_workbook(conn, pid, wb)
    conn.execute("UPDATE core.source_documents SET doc_type='other', classification='{\"by\": \"officer\"}' "
                 "WHERE id=(SELECT source_document_id FROM core.document_revisions WHERE id=%s)", (a["id"],))
    assert registry.register_cost_workbook(conn, pid, wb)["doc_type"] == "other"
    with pytest.raises(ValueError, match="another project|already registered in project"):
        registry.register_cost_workbook(conn, other, wb)


def test_register_tool_and_import_folder_type_the_workbook(conn, tmp_path, monkeypatch):
    from hyperion_extract import project_setup, tools
    pid = _project(conn)
    folder = tmp_path / "in"
    folder.mkdir()
    wb = _workbook(folder / "Cost Estimate - Road works.xlsx")
    monkeypatch.setenv("HYPERION_IMPORT_ROOT", str(tmp_path))
    monkeypatch.setenv("HYPERION_BOQ_DIR", str(tmp_path / "boq"))
    out = project_setup.import_folder(conn, {"project": pid, "folder": str(folder)})
    row = next(d for d in out["documents"] if d["file"] == wb.name)
    assert row["doc_type"] == "cost_estimate" and row["status"] == "confirmed"
    r = tools.dpr_boq_register(conn, {"project": pid, "path": str(wb)}, None)
    assert r["new"] is False and r["document"]["id"] == row["revision_id"] and r["document"]["sheets"] == 3
    assert "storage_uri" not in r["document"]
