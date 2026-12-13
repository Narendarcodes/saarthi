"""Spec 02 on Postgres (synthetic data): project facts from a main report (AC2.1) and the Ask log append + read
(AC2.11) through the same tools the workbench bridge calls. Needs HYPERION_TEST_DSN; skipped otherwise."""
import os
import uuid

import psycopg
import pymupdf
import pytest

from dbfixtures import _write
from hyperion_extract import db, registry
from hyperion_extract import tools as T

DSN = os.environ.get("HYPERION_TEST_DSN")
pytestmark = pytest.mark.skipif(not DSN, reason="HYPERION_TEST_DSN not set")
PID = "TEST-S02"


@pytest.fixture(scope="module")
def conn():
    name = "hyp_s02_" + uuid.uuid4().hex[:8]
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    c = db.connect(psycopg.conninfo.make_conninfo(DSN, dbname=name))
    assert "0007_ask_log.sql" in db.migrate(c)
    yield c
    c.close()
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE {name} WITH (FORCE)")


def main_report(path):
    doc = pymupdf.open()
    _write(doc.new_page(width=595, height=842), ["Upgradation of Existing 2-Lane to 4-Lane of Alpha - Gamma Section of NH-999X",
                                                  "DRAFT DPR (MAIN REPORT) MARCH 2031"])
    _write(doc.new_page(width=595, height=842), ["Upgradation of Existing 2-Lane to 4-Lane of Alpha - Gamma Section of NH-999X",
                                                  "(Design Chainage km 10+250 to km 42+900) in the State of Examplestate"])
    doc.save(str(path))
    return path


def test_project_facts_and_ask_log(conn, tmp_path):
    r = registry.register_document(conn, PID, main_report(tmp_path / "main.pdf"), "main_report")
    registry.ingest_revision(conn, r["revision_id"])
    conn.commit()
    out = T.run_tool(conn, "dpr_project_facts", {"project": PID})
    assert {"project.nh_no", "project.chainage_start", "project.chainage_end", "project.state"} <= set(out["found"])
    assert "project.from" in out["missing"] and "project.design_length" in out["missing"]  # not in the text: not stored, not guessed
    facts = {f["fact_key"]: f for f in T.run_tool(conn, "dpr_facts", {"project": PID, "prefix": "project."})["facts"]}
    assert facts["project.chainage_start"]["raw_value"] == "10+250" and facts["project.chainage_start"]["page"] == 2
    assert facts["project.state"]["raw_value"] == "Examplestate" and facts["project.nh_no"]["doc_id"] == str(r["revision_id"])
    # re-running replaces, never duplicates
    T.run_tool(conn, "dpr_project_facts", {"project": PID})
    assert T.run_tool(conn, "dpr_facts", {"project": PID, "prefix": "project."})["count"] == len(facts)

    saved = T.run_tool(conn, "dpr_ask_log", {"project": PID, "question": "Which checks failed?", "answer": "2 checks failed.",
                                             "reviewer": "Officer A", "mode": "tools", "tools": ["dpr_findings"], "ms": 640,
                                             "sources": [{"doc": "main.pdf", "page": 2, "doc_id": str(r["revision_id"])}]})
    assert saved["id"] and saved["project"] == PID
    act = T.run_tool(conn, "dpr_activity", {"project": PID})
    ask = [e for e in act["events"] if e["kind"] == "ask"]
    assert len(ask) == 1 and ask[0]["title"] == "Which checks failed?" and ask[0]["detail"] == "2 checks failed."
    assert ask[0]["reviewer"] == "Officer A" and ask[0]["sources"][0]["page"] == 2 and ask[0]["at"]
    assert any(e["kind"] == "import" for e in act["events"])
    tel = [t for t in act["telemetry"] if t["tool"].startswith("ask")]
    assert tel and tel[0]["ms"] == 640 and tel[0]["status"] == "ok" and tel[0]["tokens"] is None
    # the log stays append-only, and the officer decision history is not polluted by Ask rows
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("DELETE FROM validation.review_decisions WHERE target_type='ask'")
    conn.rollback()
    assert T.run_tool(conn, "dpr_review_history", {"project": PID})["count"] == 0
