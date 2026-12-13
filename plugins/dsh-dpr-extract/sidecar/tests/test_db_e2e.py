"""End-to-end on Postgres + pgvector (synthetic data, mock inference). Needs HYPERION_TEST_DSN
pointing at a server where the user may create databases; skipped otherwise."""
import json
import os
import uuid
from pathlib import Path

import psycopg
import pytest

from dbfixtures import make_dpr, make_standard, make_structure_table, make_tcs
from hyperion_extract import db, registry, rules, rag, t2p, tcs, xdoc, findings, standards
from hyperion_extract.adapters import GraniteDocling2BAdapter, XiaomiOCR0Adapter, LiveInferenceUnavailable
from hyperion_extract.embed import HashingEmbedder
from hyperion_extract.facts import add_manual_fact
from hyperion_extract.worker import run_engines

DSN = os.environ.get("HYPERION_TEST_DSN")
pytestmark = pytest.mark.skipif(not DSN, reason="HYPERION_TEST_DSN not set")
PID = "TEST-PRJ"


@pytest.fixture(scope="module")
def conn(tmp_path_factory):
    name = "hyp_test_" + uuid.uuid4().hex[:8]
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    dsn = psycopg.conninfo.make_conninfo(DSN, dbname=name)
    c = db.connect(dsn)
    assert db.migrate(c) == ["0001_core.sql", "0002_standards.sql", "0003_validation.sql", "0004_views_grants.sql",
                              "0005_xdoc_module.sql", "0006_supersede_runs.sql", "0007_ask_log.sql", "0008_project_setup.sql", "0009_kb_import.sql", "0010_jobs.sql", "0011_reviewer_id.sql"]
    assert db.migrate(c) == []
    yield c
    c.close()
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE {name} WITH (FORCE)")


@pytest.fixture(scope="module")
def world(conn, tmp_path_factory):
    d = tmp_path_factory.mktemp("docs")
    emb = HashingEmbedder()
    std = standards.ingest_standard(conn, make_standard(d / "irc37.pdf"), "https://example.invalid/irc.gov.in.037.2019.pdf",
                                    expected={"edition": "IRC:37-2018"}, embedder=emb)
    rules.load_cards(conn)
    tr = make_dpr(d / "traffic.pdf", "traffic", {"MCV": "5.11", "LCV": "1.20"}, "0.50", {"MCV": "5.0"}, "23 Apr 2026")
    pv = make_dpr(d / "pavement.pdf", "pavement", {"MCV": "1.20", "LCV": "5.11"}, "0.40", {"MCV": "4.0"}, "22 Apr 2026", extra=["Design MSA 31.42"])
    rows = [{"sr": 1, "from": "10+000", "to": "10+500", "length": "500", "tcs_id": "TCS-1"},
            {"sr": 2, "from": "10+500", "to": "11+300", "length": "790", "tcs_id": "TCS-2"},
            {"sr": 4, "from": "11+350", "to": "11+600", "length": "250", "tcs_id": "TCS-9"}]
    tc = make_tcs(d / "tcs.pdf", rows)
    revs = {}
    for name, path, dt in (("traffic", tr, "traffic_report"), ("pavement", pv, "pavement_report"), ("tcs", tc, "tcs_schedule")):
        r = registry.register_document(conn, PID, path, dt)
        registry.ingest_revision(conn, r["revision_id"], embedder=emb)
        revs[name] = r
    sha = {k: conn.execute("SELECT sha256 FROM core.document_revisions WHERE id=%s", (v["revision_id"],)).fetchone()["sha256"] for k, v in revs.items()}
    C = lambda key, code, val, label=None: {"fact_key": key, "label": label or key, "parameter_code": code, "raw_value": val}
    fx_tr = {(sha["traffic"], 0): [C("t.vdf.mcv", "traffic.vdf.MCV", "5.11"), C("t.vdf.lcv", "traffic.vdf.LCV", "1.20"), C("t.ldf", "traffic.ldf", "0.50"),
                                   C("t.g", "traffic.growth.MCV", "5.0"), C("t.date", "traffic.survey_date", "23 Apr 2026")]}
    fx_pv = {(sha["pavement"], 0): [C("p.vdf.mcv", "pavement.vdf.MCV", "1.20"), C("p.vdf.lcv", "pavement.vdf.LCV", "5.11"), C("p.ldf", "pavement.ldf", "0.40"),
                                    C("p.g", "pavement.growth.MCV", "4.0"), C("p.date", "pavement.survey_date", "22 Apr 2026"), C("p.msa", "pavement.design_msa", "31.42")]}
    fx_tc = {(sha["tcs"], 0): [C(f"tcs.{r['sr']}", "tcs.row", json.dumps(r)) for r in rows] + [C("dr1", "tcs.drawing", "TCS-1"), C("dr2", "tcs.drawing", "TCS-2")]}
    summ = {}
    for name, fx in (("traffic", fx_tr), ("pavement", fx_pv), ("tcs", fx_tc)):
        summ[name] = run_engines(conn, revs[name]["revision_id"], [XiaomiOCR0Adapter("mock", fixtures=fx), GraniteDocling2BAdapter("mock", fixtures={})])
    pr = revs["pavement"]["revision_id"]
    for k, code, v in (("prj.pt", "project.pavement_type", "flexible"), ("prj.wt", "project.work_type", "new"),
                       ("prj.ct", "project.carriageway_type", "two lane two way"), ("prj.rc", "project.road_category", "NH"), ("prj.dp", "traffic.design_period", "15")):
        add_manual_fact(conn, PID, pr, 0, k, k, code, v)
    conn.commit()
    return {"std": std, "revs": revs, "summ": summ, "emb": emb}


def test_registration_idempotent_and_ingested(conn, world):
    r = world["revs"]["traffic"]
    path = conn.execute("SELECT storage_uri FROM core.document_revisions WHERE id=%s", (r["revision_id"],)).fetchone()["storage_uri"]
    again = registry.register_document(conn, PID, path, "traffic_report")
    assert again["new"] is False and again["revision_id"] == r["revision_id"]
    pc = conn.execute("SELECT class, text_layer_usable FROM core.page_classifications WHERE revision_id=%s", (r["revision_id"],)).fetchone()
    assert pc["text_layer_usable"] is True
    assert conn.execute("SELECT count(*) n FROM core.evidence_chunks WHERE project_id=%s", (PID,)).fetchone()["n"] >= 3


def test_mock_runs_are_labelled(conn, world):
    runs = conn.execute("SELECT DISTINCT mode, vram_check FROM core.extraction_runs").fetchall()
    assert {r["mode"] for r in runs} == {"mock"}
    assert {r["vram_check"] for r in runs} == {"unavailable"}  # no GPU: never 'released'


def test_live_backend_refuses_without_gpu():
    a = XiaomiOCR0Adapter("live")
    with pytest.raises(LiveInferenceUnavailable):
        a.load()


def test_facts_verified_against_text_layer(conn, world):
    rows = conn.execute("SELECT parameter_code, status FROM core.fact_current WHERE parameter_code LIKE 'traffic.vdf%%'").fetchall()
    assert rows and all(r["status"] == "verified" for r in rows)


def test_standard_identity_and_clauses(conn, world):
    s = world["std"]
    assert s["edition"] == "IRC:37-2018" and s["revision_note"] == "Fourth Revision" and s["publication"] == "November 2018"
    nos = {r["clause_no"] for r in conn.execute("SELECT clause_no FROM standards.clauses")}
    assert {"2.1", "4.2.2", "4.5.1.3", "4.6.1"} <= nos and "1.7" not in nos and "5.0" not in nos
    eq = conn.execute("SELECT has_formula, formula_text_layer_ok FROM standards.clauses WHERE clause_no='4.6.1'").fetchone()
    assert eq["has_formula"] is True


def test_card_without_source_phrase_is_rejected(conn, world, tmp_path):
    bad = {"id": "T2P-99", "version": "1", "module": "T2P", "title": "invented", "code_ref": "x", "internal_consistency": False,
           "standard_id": "IRC:37", "edition": "IRC:37-2018", "clause_no": "4.2.2", "evidence_phrases": ["a minimum annual growth rate of 7 per cent"]}
    (tmp_path / "T2P-99.json").write_text(json.dumps(bad))
    with pytest.raises(ValueError, match="evidence phrase not found"):
        rules.load_cards(conn, tmp_path)
    conn.rollback()


def test_ensure_cards_loads_only_new_cards(conn, world, tmp_path):
    """A card added to schemas/rules after `rules load` is loaded by the next validate (ensure_cards); a loaded card is
    left alone, and a clause card without its source phrase is skipped, not loaded."""
    good = {"id": "XDOC-ENS-01", "version": "1", "module": "XDOC", "title": "new card", "code_ref": "x", "internal_consistency": True}
    bad = {"id": "T2P-98", "version": "1", "module": "T2P", "title": "invented", "code_ref": "x", "internal_consistency": False,
           "standard_id": "IRC:37", "edition": "IRC:37-2018", "clause_no": "4.2.2", "evidence_phrases": ["a minimum annual growth rate of 7 per cent"]}
    (tmp_path / "XDOC-ENS-01.json").write_text(json.dumps(good))
    (tmp_path / "T2P-98.json").write_text(json.dumps(bad))
    assert rules.ensure_cards(conn, tmp_path) == ["XDOC-ENS-01"]
    assert rules.ensure_cards(conn, tmp_path) == []
    ids = {r["id"] for r in conn.execute("SELECT id FROM validation.rules WHERE id IN ('XDOC-ENS-01','T2P-98')").fetchall()}
    assert ids == {"XDOC-ENS-01"}
    conn.rollback()


def test_t2p_and_lineage(conn, world):
    res = t2p.run(conn, PID)
    tcs_res = tcs.run(conn, PID)
    conn.commit()
    st = {}
    for r in res + tcs_res:
        if r["finding_id"]:
            st.setdefault(conn.execute("SELECT rule_id FROM validation.validation_runs WHERE id=%s", (r["run_id"],)).fetchone()["rule_id"], set()).add(r["state"])
    assert st["T2P-01"] == {"Failed"}                    # VDF swap detected
    assert st["T2P-02"] == {"Failed"} and st["T2P-07"] == {"Failed"}
    assert st["T2P-08"] == {"Review required"}           # draft card: never MATCHED
    assert st["T2P-09"] == {"Review required"}           # would fail (0.40 vs 0.50) but pending expert
    assert st["T2P-10"] == {"Review required"}
    assert "Failed" in st["TCS-02"] and "Failed" in st["TCS-06"] and "Failed" in st["TCS-08"]
    assert findings.lineage_violations(conn, PID) == []
    lin = conn.execute("SELECT * FROM validation.finding_lineage WHERE rule_id='T2P-09'").fetchall()
    assert lin and all(l["clause_no"] == "4.5.1" and l["edition"] == "IRC:37-2018" and l["filename"] and l["revision_sha256"] for l in lin)
    comp = conn.execute("SELECT computed FROM validation.validation_runs WHERE rule_id='T2P-09'").fetchone()["computed"]
    assert comp["deterministic_outcome"] == "Failed"


def test_xdoc_rules_on_synthetic_project(conn, world, tmp_path):
    """TCS-C7, XDOC-01, XDOC-02 end to end on a separate synthetic project (owner-approved 2026-12-05)."""
    pid = "XDOC-PRJ"
    sched = [{"sr": 1, "from": "0+000", "to": "1+000", "length": "1000", "tcs_id": "TCS-1"},
             {"sr": 2, "from": "1+000", "to": "2+000", "length": "1000", "tcs_id": "TCS-2"}]
    r = registry.register_document(conn, pid, make_tcs(tmp_path / "x.pdf", sched), "tcs_schedule", "R0")
    registry.ingest_revision(conn, r["revision_id"], embedder=world["emb"])
    rid = r["revision_id"]
    facts = [(f"s{d['sr']}", "tcs.row", d) for d in sched] + [
        ("r1", "xdoc.tcs_ref_row", {"table": "drain", "from": "0+000", "to": "1+000", "tcs_id": "TCS-1"}),
        ("r2", "xdoc.tcs_ref_row", {"table": "drain", "from": "1+050", "to": "2+000", "tcs_id": "TCS-2"}),
        ("t1", "xdoc.structure_total", {"type": "VUP", "count": "2", "doc": "schedule_b"}),
        ("t2", "xdoc.structure_total", {"type": "VUP", "count": "3", "doc": "main_report"}),
        ("c1", "xdoc.summary_count", {"group": "SB", "type": "VUP", "count": "2", "doc": "schedule_b"}),
        ("c2", "xdoc.summary_count", {"group": "SB", "type": "PUP", "count": "1", "doc": "schedule_b"}),
        ("w1", "xdoc.summary_row", {"group": "SB", "type": "VUP"}), ("w2", "xdoc.summary_row", {"group": "SB", "type": "VUP"})]
    for k, code, v in facts:
        add_manual_fact(conn, pid, rid, 0, k, k, code, json.dumps(v))
    res = xdoc.run(conn, pid)
    conn.commit()
    st = {}
    for x in res:
        st.setdefault(conn.execute("SELECT rule_id FROM validation.validation_runs WHERE id=%s", (x["run_id"],)).fetchone()["rule_id"], []).append(x["state"])
    assert st == {"TCS-C7": ["Failed"], "XDOC-01": ["Failed"], "XDOC-02": ["Failed", "Passed"], "XDOC-SCH-01": ["Not evaluated"]}
    assert findings.lineage_violations(conn, pid) == []
    e = registry.register_document(conn, "XDOC-EMPTY", make_tcs(tmp_path / "e.pdf", sched[:1]), "tcs_schedule", "R0")
    empty = xdoc.run(conn, "XDOC-EMPTY")
    assert e["revision_id"] and {x["state"] for x in empty} == {"Not evaluated"} and all(x["finding_id"] is None for x in empty)
    conn.rollback()


def test_xdoc_sch01_dpr_vs_schedule_from_text_layer(conn, world, tmp_path, monkeypatch):
    """XDOC-SCH-01 (owner 13 Dec 2026): the structure tables are read from the PDFs on a normal validate, one finding
    per structure type, the DPR fact first and the Schedule fact second (page + bbox), and a re-run reads nothing twice."""
    pid = "SCH-PRJ"
    mr = make_structure_table(tmp_path / "mr.pdf", "dpr", [(1, "Box Culvert", "95 Nos."), (2, "Flyover", "02 Nos.")])
    sb = make_structure_table(tmp_path / "sb.pdf", "schedule", [(1, "Flyover", "02"), (2, "Box Culverts", "92"), (3, "ROB", "-")])
    for path, dt in ((mr, "main_report"), (sb, "schedule_b")):
        r = registry.register_document(conn, pid, path, dt, "R0")
        registry.ingest_revision(conn, r["revision_id"], embedder=world["emb"])
    conn.commit()
    T.run_tool(conn, "dpr_validate", {"project": pid})
    got = [f for f in T.run_tool(conn, "dpr_findings", {"project": pid})["findings"] if f["rule_id"] == "XDOC-SCH-01"]
    by_state = sorted((f["state"], f["message"]) for f in got)
    assert by_state == [("Failed", "Box Culvert: DPR Main Report Table 9-9 states 95 Nos.; Schedule B para 1.1 states 92"),
                        ("Passed", "Flyover: DPR Main Report Table 9-9 states 02 Nos.; Schedule B para 1.1 states 02")]
    box = next(f for f in got if f["state"] == "Failed")
    assert [e["document"] for e in box["evidence"]] == ["mr.pdf", "sb.pdf"]
    assert all(e["pdf_page_index"] == 0 and e["bbox"] and e["fact_status"] == "verified" and e["extraction_mode"] == "live" for e in box["evidence"])
    assert box["lineage_problem"] is None
    n = conn.execute("SELECT count(*) n FROM core.fact_current WHERE project_id=%s AND parameter_code='xdoc.structure_count'", (pid,)).fetchone()["n"]
    T.run_tool(conn, "dpr_validate", {"project": pid})
    assert conn.execute("SELECT count(*) n FROM core.fact_current WHERE project_id=%s AND parameter_code='xdoc.structure_count'", (pid,)).fetchone()["n"] == n == 5
    assert len([f for f in T.run_tool(conn, "dpr_findings", {"project": pid})["findings"] if f["rule_id"] == "XDOC-SCH-01"]) == 2
    conn.commit()


def test_xdoc_sch01_locator_finds_differently_captioned_table(conn, world, tmp_path, monkeypatch):
    """Locator (owner 13 Dec 2026): with a model allowed (mocked here), a DPR table whose caption the caption path does
    not know is still read; the model's page/row answer is provenance in computed.located_by, the counts are the
    printed ones, and the retrieval hits name pages of the document."""
    import json as _json
    import pymupdf
    from hyperion_extract import locator as L
    pid = "SCH-LOC"
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "Table 3-1 Bridges and culverts to be built under the project", fontsize=10)
    xs, y, h = [60, 120, 300, 400], 80, 18
    for i, row in enumerate([["Sl.", "Structure", "Total"], ["1", "Box Culvert", "95 Nos."], ["2", "Flyover", "02 Nos."]]):
        for j, cell in enumerate(row):
            p.draw_rect(pymupdf.Rect(xs[j], y + i * h, xs[j + 1], y + (i + 1) * h), color=(0, 0, 0), width=0.8)
            p.insert_text((xs[j] + 3, y + i * h + 12), cell, fontsize=9)
    doc.save(str(tmp_path / "mr.pdf"))
    sb = make_structure_table(tmp_path / "sb.pdf", "schedule", [(1, "Flyover", "02"), (2, "Box Culverts", "92")])
    for path, dt in ((tmp_path / "mr.pdf", "main_report"), (sb, "schedule_b")):
        r = registry.register_document(conn, pid, path, dt, "R0")
        registry.ingest_revision(conn, r["revision_id"], embedder=world["emb"])
    conn.commit()

    def fake(messages):
        user = messages[-1]["content"]
        if "Document: DPR Main Report" in user:
            return _json.dumps({"found": True, "page": 1, "table_label": "Table 3-1",
                                "rows": [{"label": "Box Culvert", "type": "Box Culvert"}, {"label": "Flyover", "type": "Flyover"}]})
        return _json.dumps({"found": True, "page": 1, "table_label": "1.1",
                            "rows": [{"label": "Flyover", "type": "Flyover"}, {"label": "Box Culverts", "type": "Box Culvert"}]})
    monkeypatch.setattr(L, "default_llm", lambda: (fake, None))
    monkeypatch.setattr(L, "model_name", lambda: "mock-model")
    T.run_tool(conn, "dpr_validate", {"project": pid})
    got = [f for f in T.run_tool(conn, "dpr_findings", {"project": pid})["findings"] if f["rule_id"] == "XDOC-SCH-01"]
    assert sorted((f["state"], f["message"]) for f in got) == [
        ("Failed", "Box Culvert: DPR Main Report Table 3-1 states 95 Nos.; Schedule B para 1.1 states 92"),
        ("Passed", "Flyover: DPR Main Report Table 3-1 states 02 Nos.; Schedule B para 1.1 states 02")]
    comp = [r["computed"] for r in conn.execute("SELECT computed FROM validation.validation_runs WHERE project_id=%s AND rule_id='XDOC-SCH-01'", (pid,)).fetchall()]
    lb = comp[0]["located_by"]
    assert lb["dpr"]["located_by"] == "llm" and lb["schedule"]["located_by"] == "llm" and lb["dpr"]["model"] == "mock-model"
    assert lb["dpr"]["page"] == 1 and lb["dpr"]["table"] == "Table 3-1" and lb["schedule"]["table"] == "para 1.1"
    assert lb["dpr"]["retrieval"][0]["page"] == 1 and lb["dpr"]["retrieval"][0]["via"].startswith("postgres-fts")
    conn.commit()


def test_finding_without_fact_link_is_rejected(conn, world):
    run = conn.execute("SELECT id FROM validation.validation_runs WHERE rule_id='T2P-01' LIMIT 1").fetchone()
    with pytest.raises(psycopg.errors.RaiseException, match="lineage contract"):
        with conn.transaction():
            conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
            conn.execute("INSERT INTO validation.findings (validation_run_id, severity, state, message) VALUES (%s,'error','Failed','orphan')", (run["id"],))
    conn.rollback()


def test_applicability_not_evaluated_without_inputs(conn, world):
    from hyperion_extract.applicability import resolve_irc37
    registry.ensure_project(conn, "EMPTY")
    assert resolve_irc37(conn, "EMPTY")["outcome"] == "NOT_EVALUATED"
    conn.rollback()


def test_two_corpus_rag(conn, world):
    e = world["emb"]
    r = rag.search(conn, "standards", "cl. 4.2.2", edition="IRC:37-2018", embedder=e)
    assert r["route"] == "exact_clause" and r["results"][0]["clause_no"] == "4.2.2"
    r = rag.search(conn, "standards", "minimum annual growth rate commercial vehicles", edition="IRC:37-2018", embedder=e)
    assert not r["abstained"] and r["results"][0]["clause_no"] == "4.2.2" and r["mock_embeddings"]
    assert rag.search(conn, "standards", "growth", edition="IRC:37-2012", embedder=e)["abstained"]   # editions never mixed
    r = rag.search(conn, "evidence", "axle load survey date", project_id=PID, embedder=e)
    assert not r["abstained"]
    assert rag.search(conn, "evidence", "zzqx unrelated", project_id=PID)["abstained"]
    with pytest.raises(ValueError):
        rag.search(conn, "evidence", "x")
    conn.commit()


# ---- A8: dpr_* tool layer + CLI (tools.py) ----
from hyperion_extract import tools as T  # noqa: E402


def test_tools_findings_carry_full_lineage(conn, world):
    out = T.run_tool(conn, "dpr_validate", {"project": PID})
    assert out["lineage_violations"] == [] and out["finding_ids"]
    fs = T.run_tool(conn, "dpr_findings", {"project": PID})["findings"]
    assert fs and all(f["evidence"] and f["lineage_problem"] is None for f in fs)
    for f in fs:
        for e in f["evidence"]:
            assert e["document"] and len(e["revision_sha256"]) == 64 and e["pdf_page_index"] is not None and e["raw_value"] is not None
        if not f["internal_consistency"]:
            assert f["clause"] and f["clause"]["edition"] == "IRC:37-2018"
    vdf = [f for f in fs if f["rule_id"] == "T2P-01"]
    assert vdf and vdf[0]["state"] == "Failed" and {e["extraction_mode"] for e in vdf[0]["evidence"]} <= {"mock", None}


def test_tools_review_is_append_only_and_validated(conn, world):
    fid = T.run_tool(conn, "dpr_findings", {"project": PID})["findings"][0]["id"]
    with pytest.raises(T.ToolError, match="needs a reason"):
        T.run_tool(conn, "dpr_review", {"finding_id": str(fid), "action": "reject", "reviewer": "officer"})
    r = T.run_tool(conn, "dpr_review", {"finding_id": str(fid), "action": "accept", "reviewer": "officer"})
    assert r["review_status"] == "accepted"
    assert conn.execute("SELECT count(*) n FROM validation.review_decisions WHERE target_id=%s", (str(fid),)).fetchone()["n"] == 1
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("DELETE FROM validation.review_decisions")
    conn.rollback()


def test_t87_review_records_reviewer_id(conn, world):
    # Spec 08 T8.7 (AC8.7): the signed-in user's id is stored with the decision; none when sign-in is off.
    fid = str(T.run_tool(conn, "dpr_findings", {"project": PID})["findings"][0]["id"])
    T.run_tool(conn, "dpr_review", {"finding_id": fid, "action": "comment", "reviewer": "Asha Rao", "reviewer_id": "asha"})
    T.run_tool(conn, "dpr_review", {"finding_id": fid, "action": "comment", "reviewer": "Desk officer"})
    h = T.run_tool(conn, "dpr_review_history", {"finding_id": fid})
    rows = h["decisions"] if isinstance(h, dict) and "decisions" in h else h
    got = [(d["reviewer"], d["reviewer_id"]) for d in rows][-2:]
    assert got == [("Asha Rao", "asha"), ("Desk officer", None)]
    T.run_tool(conn, "dpr_requirement_review", {"req_id": "T87-1", "action": "accept", "reviewer": "Asha Rao", "reviewer_id": "asha"})
    dec = T.run_tool(conn, "dpr_requirement_decisions", {})
    assert "asha" in json.dumps(dec, default=str)


def test_w1f_review_is_project_checked(conn, world):
    # T8.5 follow-up: a finding id from another project neither reads nor writes under that project.
    fid = str(T.run_tool(conn, "dpr_findings", {"project": PID})["findings"][0]["id"])
    assert T.run_tool(conn, "dpr_review_history", {"finding_id": fid, "project": "NOT-" + PID})["count"] == 0
    assert T.run_tool(conn, "dpr_review_history", {"finding_id": fid, "project": PID})["count"] >= 1
    with pytest.raises(T.ToolError, match="is not in project"):
        T.run_tool(conn, "dpr_review", {"finding_id": fid, "action": "comment", "reviewer": "x", "project": "NOT-" + PID})
    T.run_tool(conn, "dpr_review", {"finding_id": fid, "action": "comment", "reviewer": "x", "project": PID})


def test_tools_inputs_status_and_unknown(conn, world):
    with pytest.raises(T.ToolError, match="missing required"):
        T.run_tool(conn, "dpr_facts", {})
    with pytest.raises(T.ToolError, match="unknown tool"):
        T.run_tool(conn, "dpr_delete_everything", {})
    st = T.run_tool(conn, "dpr_extract_status", {"project": PID})
    assert st["live_runs"] == 0 and {r["mode"] for r in st["runs"]} == {"mock"}
    assert T.run_tool(conn, "dpr_standards_search", {"query": "cl. 4.2.2", "edition": "IRC:37-2018"})["route"] == "exact_clause"
    assert T.run_tool(conn, "dpr_facts", {"project": PID, "prefix": "traffic.vdf"})["count"] >= 2


def test_catalog_reads_what_the_engine_holds(conn, world):
    cat = T.run_tool(conn, "dpr_catalog", {"project": PID})
    assert {"standards", "rules", "documents", "extraction", "embedding_models"} <= set(cat)
    assert any(s["edition"] == "IRC:37-2018" and s["clauses"] > 0 for s in cat["standards"])
    assert cat["rules"] and all(r["approval_status"] for r in cat["rules"])
    docs = cat["documents"]
    assert docs and all(d["page_count"] > 0 and len(d["sha256"]) == 64 for d in docs)
    assert sum(d["facts"] for d in docs) == conn.execute(
        "SELECT count(*) n FROM core.engineering_facts WHERE project_id=%s AND is_active", (PID,)).fetchone()["n"]
    with pytest.raises(T.ToolError, match="missing required"):
        T.run_tool(conn, "dpr_catalog", {})
    json.dumps(cat, default=str)  # the bridge sends it as JSON


def test_export_snapshot_shape(conn, world):
    snap = T.export_workbench(conn, PID)
    assert snap["schema"] == "hyperion.workbench.v1" and snap["sample"] is False
    assert snap["summary"]["findings"] == len(snap["findings"]) > 0 and snap["summary"]["lineage_violations"] == 0
    text = json.dumps(snap, default=str)
    if os.environ.get("HYPERION_EXPORT_PATH"):  # synthetic data only: feeds the workbench lineage test
        Path(os.environ["HYPERION_EXPORT_PATH"]).write_text(text)


@pytest.mark.parametrize("dsn,ok", [("postgresql://u@127.0.0.1/db", True), ("host=/var/run/postgresql dbname=x", True),
                                    ("postgresql://u@db.example.com/db", False), ("host=10.0.0.5 dbname=x", False)])
def test_local_only_dsn_guard(dsn, ok, monkeypatch):
    monkeypatch.delenv("HYPERION_ALLOW_REMOTE_DB", raising=False)
    if ok:
        T.ensure_local_dsn(dsn)
    else:
        with pytest.raises(T.ToolError, match="local only"):
            T.ensure_local_dsn(dsn)


def test_cli_tool_json_contract(conn, world, monkeypatch, capsys):
    from hyperion_extract import cli
    monkeypatch.setenv("HYPERION_DSN", psycopg.conninfo.make_conninfo(DSN, dbname=conn.info.dbname))
    assert cli.main(["tool", "dpr_extract_status", json.dumps({"project": PID})]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["ok"] and out["result"]["live_runs"] == 0
    assert cli.main(["tool", "dpr_facts", "{}"]) == 2
    assert json.loads(capsys.readouterr().out)["ok"] is False


# ---- A9: release gate (gate.py) ----
from hyperion_extract import gate as G  # noqa: E402


def test_release_gate_passes_on_synthetic_world(conn, world, tmp_path):
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "ok.py").write_text("x = 1\n")
    res = G.run_gate(conn, PID, repo_root=tmp_path, commit="test")
    assert res["passed"], res["blocking"]
    assert res["measures"]["lineage"]["findings"] > 0 and res["hardware"] == "no live GPU run claimed"
    assert res["provenance"]["inputs"] and all(len(i["sha256"]) == 64 for i in res["provenance"]["inputs"])
    assert "PASS" in G.report_md(res)


def test_release_gate_catches_leaks_and_unsafe_matched(conn, world, tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "NH753B_traffic.pdf").write_bytes(b"%PDF")
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "notes.md").write_text("ok")
    assert G.data_leak_scan(tmp_path) == ["data/NH753B_traffic.pdf"]
    rule = conn.execute("SELECT id, version, clause_id FROM validation.rules WHERE NOT internal_consistency AND approval_status <> 'expert_confirmed' LIMIT 1").fetchone()
    conn.execute("INSERT INTO validation.project_applicability (project_id, rule_id, rule_version, clause_id, outcome, basis, reason) "
                 "VALUES (%s,%s,%s,%s,'MATCHED','{}','injected for test')", (PID, rule["id"], rule["version"], rule["clause_id"]))
    res = G.run_gate(conn, PID, repo_root=tmp_path, commit="test")
    assert not res["passed"]
    assert res["blocking"]["applicability_safety_0"] is False and res["blocking"]["no_nhai_or_standards_data_in_git"] is False
    conn.rollback()


def test_reingest_is_idempotent_and_supersede_deactivates(conn, world, tmp_path):
    rid = world["revs"]["tcs"]["revision_id"]
    active = lambda r: conn.execute("SELECT count(*) n FROM core.evidence_chunks WHERE revision_id=%s AND is_active", (r,)).fetchone()["n"]
    n0 = active(rid)
    assert registry.ingest_revision(conn, rid)["skipped"] == "already ingested"
    registry.ingest_revision(conn, rid, force=True)
    assert active(rid) == n0  # forced re-ingest replaces, never duplicates active chunks
    rows = [{"sr": 1, "from": "10+000", "to": "10+500", "length": "500", "tcs_id": "TCS-1"}]
    d = tmp_path / "v2"; d.mkdir()
    new = registry.register_document(conn, "SUP-PRJ", make_tcs(d / "a.pdf", rows), "tcs_schedule", "R0")
    registry.ingest_revision(conn, new["revision_id"])
    rows[0]["length"] = "501"
    d2 = tmp_path / "v3"; d2.mkdir()
    newer = registry.register_document(conn, "SUP-PRJ", make_tcs(d2 / "a.pdf", rows), "tcs_schedule", "R1")
    assert newer["new"] and newer["supersedes"] == new["revision_id"]
    assert active(new["revision_id"]) == 0


def test_page_label_decodes_hex_utf16():
    class P:
        def __init__(self, s): self.s = s
        def get_label(self): return self.s
    assert registry.page_label(P("<FEFF005B0031005D0020004E0048>")) == "[1] NH"
    assert registry.page_label(P("")) is None and registry.page_label(P("iv")) == "iv"


def test_embedder_defaults_to_mock_and_backfill_is_idempotent(conn, world, monkeypatch):
    from hyperion_extract.embed import backfill, get_embedder
    monkeypatch.delenv("HYPERION_EMBED_MODEL", raising=False)
    emb = get_embedder()
    assert emb.is_mock and emb.model_id == "mock-hashing-768"
    backfill(conn, emb)
    again = backfill(conn, emb)
    assert again["evidence"] == 0 and again["standards"] == 0


def test_dense_only_hits_respect_embedder_floor(conn, world):
    class Strict(HashingEmbedder):
        dense_floor = 0.999
    out = rag.search(conn, "standards", "zzqx vbnm", edition="IRC:37-2018", embedder=Strict())
    assert out["abstained"] and out["results"] == []


def test_real_embedder_abstains_on_lexical_only_matches(conn, world):
    # A13: an off-topic question whose only hits are OR-fallback stop-word matches is not "sourced"
    class Real(HashingEmbedder):
        is_mock = False
        dense_floor = 0.999
    q = "Who composed the soundtrack of the movie Interstellar?"
    assert any(r["lexical"] is not None for r in rag.search(conn, "evidence", q, project_id=PID)["results"])  # stop-word hits exist
    out = rag.search(conn, "evidence", q, project_id=PID, embedder=Real())
    assert out["abstained"] and out["results"] == [] and not out["mock_embeddings"]
    assert rag.search(conn, "standards", "cl. 4.2.2", edition="IRC:37-2018", embedder=Real())["route"] == "exact_clause"
    assert not rag.search(conn, "standards", "cl. 4.2.2", edition="IRC:37-2018", embedder=Real())["abstained"]

    class Loose(Real):
        dense_floor = -1.0
    assert not rag.search(conn, "evidence", "axle load survey date", project_id=PID, embedder=Loose())["abstained"]
    assert rag.search(conn, "evidence", "axle load survey date", project_id="OTHER-PRJ", embedder=Loose())["abstained"]


def test_document_path_registered_only(conn, world):
    from hyperion_extract.tools import ToolError, document_path, export_workbench
    rid = str(world["revs"]["traffic"]["revision_id"])
    assert Path(document_path(conn, rid)).is_file()
    for bad in ("../../etc/passwd", "/etc/passwd", str(uuid.uuid4()), "", rid + "/.."):
        with pytest.raises(ToolError):
            document_path(conn, bad)
    t2p.run(conn, PID)
    ev = [e for f in export_workbench(conn, PID)["findings"] for e in f["evidence"]]
    assert ev and all(e["doc_id"] for e in ev if e["document"])


def test_revalidate_supersedes_instead_of_appending(conn, world):
    """P0-1: running dpr_validate twice must not double the findings, and officer decisions carry over."""
    first = T.run_tool(conn, "dpr_validate", {"project": PID})
    live = T.run_tool(conn, "dpr_findings", {"project": PID})["findings"]
    keys = [(f["rule_id"], f["rule_version"], f["message"]) for f in live]
    assert len(keys) == len(set(keys)) and len(live) == len(first["finding_ids"])
    target = live[0]
    T.run_tool(conn, "dpr_review", {"finding_id": str(target["id"]), "action": "accept", "reviewer": "test"})
    T.run_tool(conn, "dpr_validate", {"project": PID})
    again = T.run_tool(conn, "dpr_findings", {"project": PID})["findings"]
    assert len(again) == len(live)
    same = [f for f in again if (f["rule_id"], f["rule_version"], f["message"]) == keys[0]]
    assert same and same[0]["review_status"] == "accepted"
    assert G.lineage_check(conn, PID)["findings"] == len(again)


def test_search_rows_carry_openable_doc_ids(conn, world):
    """P0-2: every evidence / standards / fact row the Ask panel turns into a chip carries a doc_id the
    /api/dpr/doc route can open (a registered revision or a registered standard edition)."""
    ev = T.run_tool(conn, "dpr_evidence_search", {"project": PID, "query": "carriageway width"})
    std = T.run_tool(conn, "dpr_standards_search", {"query": "design period", "edition": "IRC:37-2018"})
    fx = T.run_tool(conn, "dpr_facts", {"project": PID})
    rows = (ev.get("results") or []) + (std.get("results") or []) + fx["facts"][:5]
    assert rows
    for r in rows:
        assert r.get("doc_id"), r
        assert T.document_path(conn, r["doc_id"])


def test_r1_rerun_keeps_cross_document_results(conn, world, tmp_path):
    """R1 (owner 13 Dec 2026): the workbench re-run (dpr_validate) supersedes all old results, so it must re-run XDOC /
    TCS-C7 too; "VUP count: Schedule B 3 vs Main Report 4" stays Failed after a second re-run."""
    pid = "R1-PRJ"
    sched = [{"sr": 1, "from": "0+000", "to": "1+000", "length": "1000", "tcs_id": "TCS-1"}]
    r = registry.register_document(conn, pid, make_tcs(tmp_path / "r1.pdf", sched), "tcs_schedule", "R0")
    registry.ingest_revision(conn, r["revision_id"], embedder=world["emb"])
    for k, code, v in (("s1", "tcs.row", sched[0]),
                       ("t1", "xdoc.structure_total", {"type": "VUP", "count": "3", "doc": "schedule_b"}),
                       ("t2", "xdoc.structure_total", {"type": "VUP", "count": "4", "doc": "main_report"}),
                       ("r1", "xdoc.tcs_ref_row", {"table": "drain", "from": "0+000", "to": "1+000", "tcs_id": "TCS-1"})):
        add_manual_fact(conn, pid, r["revision_id"], 0, k, k, code, json.dumps(v))
    conn.commit()

    def live():
        return {(f["rule_id"], f["state"]) for f in T.run_tool(conn, "dpr_findings", {"project": pid})["findings"]}
    T.run_tool(conn, "dpr_validate", {"project": pid})
    first = live()
    T.run_tool(conn, "dpr_validate", {"project": pid})
    second = live()
    assert ("XDOC-01", "Failed") in first and ("XDOC-01", "Failed") in second
    assert {rule for rule, _ in second} >= {"TCS-01", "XDOC-01", "TCS-C7"}
    msgs = [f["message"] for f in T.run_tool(conn, "dpr_findings", {"project": pid})["findings"] if f["rule_id"] == "XDOC-01"]
    assert len(msgs) == len(set(msgs)) and any("3" in m and "4" in m for m in msgs)
    conn.commit()
