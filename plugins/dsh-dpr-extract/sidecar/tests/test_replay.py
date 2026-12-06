"""Replay importer on a tiny synthetic benchmark package (no NHAI data). DB part needs HYPERION_TEST_DSN."""
import csv
import json
import os
import uuid
import zipfile

import psycopg
import pytest

from dbfixtures import make_dpr, make_tcs
from hyperion_extract import db, registry, tcs
from hyperion_extract.cli import main as cli_main
from hyperion_extract.embed import HashingEmbedder
from hyperion_extract.replay import PackageError, import_package, open_package, plan, read_package

DSN = os.environ.get("HYPERION_TEST_DSN")
PID = "REPLAY-PRJ"


def make_package(root, docs):
    """docs: {page_id: (pdf_path, page_index_0, key_facts list)}; plus one TCS transcription."""
    kit, res = root / "pkg" / "01_input_kit", root / "pkg" / "02_review_results"
    (res / "transcriptions").mkdir(parents=True)
    kit.mkdir(parents=True)
    with (kit / "selected_pages.csv").open("w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["sample_id", "source_file", "source_sha256", "pdf_page_index_1based", "printed_page_label", "category"])
        for pid, (pdf, idx, _facts) in docs.items():
            w.writerow([pid, pdf.name, db.sha256_file(pdf), idx + 1, "unknown" if pid.startswith("TS") else str(idx + 5), "x"])
    for pid, (_pdf, _idx, facts) in docs.items():
        (res / f"{pid}.json").write_text(json.dumps({"page_id": pid, "key_facts": facts}))
    (res / "transcriptions" / "TS_p001.tsv").write_text(
        "# synthetic\nSr. No.\tFrom\tTo\tLength (m)\tTCS No.\n1\t10+000\t10+500\t500\tTCS-1\n2\t10+500\t11+300\t800\tTCS-2\n")
    return root / "pkg"


RMAP = {"version": 1,
        "facts": [{"page": "TR_p001", "fact": "f01", "code": "traffic.vdf.MCV"}, {"page": "TR_p001", "fact": "f02", "code": "traffic.ldf"},
                  {"page": "PV_p001", "fact": "f01", "code": "pavement.vdf.MCV"}, {"page": "PV_p001", "fact": "f02", "code": "pavement.ldf"},
                  {"page": "PV_p001", "fact": "f03", "code": "pavement.design_msa"}],
        "tables": [{"pages": ["TS_p001"], "code": "tcs.row", "key": "sr",
                    "columns": {"sr": "Sr. No.", "from": "From", "to": "To", "length": "Length (m)", "tcs_id": "TCS No."}}]}


@pytest.fixture
def pkg(tmp_path):
    tr = make_dpr(tmp_path / "traffic.pdf", "traffic", {"MCV": "5.11"}, "0.50", {}, "1 Jan 2026")
    pv = make_dpr(tmp_path / "pavement.pdf", "pavement", {"MCV": "1.20"}, "0.50", {}, "1 Jan 2026", extra=["Design MSA 31.42"])
    ts = make_tcs(tmp_path / "tcs.pdf", [{"sr": 1, "from": "10+000", "to": "10+500", "length": "500", "tcs_id": "TCS-1"},
                                         {"sr": 2, "from": "10+500", "to": "11+300", "length": "800", "tcs_id": "TCS-2"}])
    docs = {"TR_p001": (tr, 0, [{"id": "f01", "location": "VDF MCV", "value": "5.11"}, {"id": "f02", "location": "LDF", "value": "0.50"}]),
            "PV_p001": (pv, 0, [{"id": "f01", "location": "VDF MCV", "value": "1.20"}, {"id": "f02", "location": "LDF", "value": "0.50"},
                                {"id": "f03", "location": "design msa", "value": "31.42"}]),
            "TS_p001": (ts, 0, [])}
    root = make_package(tmp_path, docs)
    (tmp_path / "map.json").write_text(json.dumps(RMAP))
    return {"dir": root, "map": tmp_path / "map.json", "pdfs": {"traffic": tr, "pavement": pv, "tcs": ts}, "tmp": tmp_path}


def test_read_package_dir_and_zip(pkg):
    p = read_package(pkg["dir"])
    assert set(p["pages"]) == {"TR_p001", "PV_p001", "TS_p001"} and p["pages"]["TR_p001"]["page_index"] == 0
    assert p["pages"]["TS_p001"]["printed_label"] is None  # "unknown" is not a label
    assert len(p["tables"]["TS_p001"]) == 2
    z = pkg["tmp"] / "pkg.zip"
    with zipfile.ZipFile(z, "w") as zf:
        for f in pkg["dir"].rglob("*"):
            zf.write(f, f.relative_to(pkg["tmp"]))
    root, tmp = open_package(z)
    try:
        assert set(read_package(root)["reviews"]) == {"TR_p001", "PV_p001", "TS_p001"}
    finally:
        tmp.cleanup()


def test_plan_maps_and_rejects_unknown(pkg):
    p = read_package(pkg["dir"])
    todo = plan(p, RMAP)
    assert [c.parameter_code for c, _ in todo["TR_p001"]] == ["traffic.vdf.MCV", "traffic.ldf"]
    rows = [json.loads(c.raw_value) for c, _ in todo["TS_p001"]]
    assert rows[1] == {"sr": "2", "from": "10+500", "to": "11+300", "length": "800", "tcs_id": "TCS-2"}
    with pytest.raises(PackageError):
        plan(p, {"facts": [{"page": "TR_p001", "fact": "f99", "code": "x"}]})
    with pytest.raises(PackageError):
        open_package(pkg["tmp"] / "nope")


@pytest.mark.skipif(not DSN, reason="HYPERION_TEST_DSN not set")
def test_import_into_db_and_validate(pkg, monkeypatch):
    name = "hyp_replay_" + uuid.uuid4().hex[:8]
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    dsn = psycopg.conninfo.make_conninfo(DSN, dbname=name)
    try:
        conn = db.connect(dsn)
        db.migrate(conn)
        emb = HashingEmbedder()
        for path, dt in ((pkg["pdfs"]["traffic"], "traffic_report"), (pkg["pdfs"]["pavement"], "pavement_report")):
            r = registry.register_document(conn, PID, path, dt)
            registry.ingest_revision(conn, r["revision_id"], embedder=emb)
        out = import_package(conn, PID, pkg["dir"], pkg["map"])
        # TCS PDF not registered -> its page is skipped and reported, never invented
        assert out["skipped_pages"] == [{"page": "TS_p001", "reason": "source not registered: tcs.pdf"}]
        assert out["facts"] == 5 and out["by_status"] == {"verified": 5}
        r = registry.register_document(conn, PID, pkg["pdfs"]["tcs"], "tcs_schedule")
        registry.ingest_revision(conn, r["revision_id"], embedder=emb)
        out = import_package(conn, PID, pkg["dir"], pkg["map"])
        assert out["skipped_pages"] == [] and out["facts"] == 7
        rows = conn.execute("SELECT raw_value, bbox FROM core.fact_current WHERE project_id=%s AND parameter_code='tcs.row' ORDER BY bbox[2]", (PID,)).fetchall()
        assert [json.loads(x["raw_value"])["sr"] for x in rows] == ["1", "2"]  # one line per row, in reading order
        assert rows[0]["bbox"][1] < rows[1]["bbox"][1]
        assert [json.loads(r["raw_value"])["sr"] for r, _ in tcs._rows(conn, PID)] == ["1", "2"]  # validator sees reading order
        f = conn.execute("SELECT * FROM core.fact_current WHERE project_id=%s AND parameter_code='traffic.vdf.MCV'", (PID,)).fetchone()
        assert f["raw_value"] == "5.11" and f["bbox"] is not None and f["engine"] == "benchmark-review"
        assert f["printed_page_label"] == "5"
        run = conn.execute("SELECT mode, params_hash FROM core.extraction_runs WHERE engine='benchmark-review' LIMIT 1").fetchone()
        assert run["mode"] == "replay" and run["params_hash"].startswith("replay:")
        # re-import supersedes instead of duplicating active facts
        import_package(conn, PID, pkg["dir"], pkg["map"])
        assert conn.execute("SELECT count(*) AS n FROM core.engineering_facts WHERE project_id=%s AND is_active", (PID,)).fetchone()["n"] == 7
        conn.close()
        # CLI subcommand on the same database
        monkeypatch.setenv("HYPERION_DSN", dsn)
        assert cli_main(["replay", PID, str(pkg["dir"]), "--map", str(pkg["map"])]) is None
    finally:
        with psycopg.connect(DSN, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE {name} WITH (FORCE)")
