"""Spec 08 T8.4 AC8.4: setup job progress, one active job per project+kind, cancel leaves no half-registered revision.
Needs Postgres (HYPERION_TEST_DSN); the runner commits, so use a scratch database."""
import os
import signal
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("HYPERION_TEST_DSN"), reason="needs Postgres")
DSN = os.environ.get("HYPERION_TEST_DSN")


@pytest.fixture
def env(tmp_path, monkeypatch):
    import psycopg
    from psycopg.rows import dict_row
    from hyperion_extract import db, project_setup
    monkeypatch.setenv("HYPERION_IMPORT_ROOT", str(tmp_path))
    c = psycopg.connect(DSN, row_factory=dict_row, autocommit=True)
    db.migrate(c)
    pid = "J" + uuid.uuid4().hex[:8].upper()
    project_setup.create(c, {"id": pid, "name": "Job test", "nh": "NH-999J", "state": "Gujarat"})
    folder = tmp_path / "dpr"; folder.mkdir()
    import pymupdf
    for i, title in enumerate(["DETAILED PROJECT REPORT MAIN REPORT", "TRAFFIC SURVEY REPORT", "Minutes of the meeting"]):
        d = pymupdf.open(); d.new_page().insert_text((72, 72), f"{title} {pid} {i}"); d.save(folder / f"v{i}.pdf")
    yield c, pid, str(folder)
    c.close()


def _revs(c, pid):
    return c.execute("SELECT sd.filename, sd.classification FROM core.document_revisions dr JOIN core.source_documents sd "
                     "ON sd.id=dr.source_document_id WHERE sd.project_id=%s ORDER BY 1", (pid,)).fetchall()


def test_job_runs_to_done_with_progress(env):
    from hyperion_extract import jobs
    c, pid, folder = env
    j = jobs.create(c, {"project": pid, "kind": "setup_import", "args": {"folder": folder}, "created_by": "Asha"})["job"]
    assert j["state"] == "queued" and j["created_by"] == "Asha"
    with pytest.raises(jobs.JobError, match="already running"):
        jobs.create(c, {"project": pid, "kind": "setup_import", "args": {"folder": folder}})
    assert jobs.run(str(j["id"]), DSN) == 0
    done = jobs.get(c, {"project": pid, "id": str(j["id"])})["job"]
    assert done["state"] == "done" and done["progress"] == 100 and len(done["result"]["documents"]) == 3
    assert [r["filename"] for r in _revs(c, pid)] == ["v0.pdf", "v1.pdf", "v2.pdf"]
    assert all(r["classification"] for r in _revs(c, pid))
    with pytest.raises(jobs.JobError, match="unknown job"):  # scoped to its project
        jobs.get(c, {"project": "OTHER", "id": str(j["id"])})


@pytest.mark.parametrize("how", ["flag", "sigterm"])
def test_cancel_leaves_no_half_registered_revision(env, monkeypatch, how):
    from hyperion_extract import jobs, project_setup
    c, pid, folder = env
    j = jobs.create(c, {"project": pid, "kind": "setup_import", "args": {"folder": folder}})["job"]
    real, calls = project_setup.doc_classify.classify, []

    def classify(pdf):
        calls.append(pdf)
        if len(calls) == 2:
            if how == "flag":
                jobs.request_cancel(c, {"project": pid, "id": str(j["id"])})
            else:  # cancel arrives mid-document, after this one would have been half written
                os.kill(os.getpid(), signal.SIGTERM)
        return real(pdf)

    monkeypatch.setattr(project_setup.doc_classify, "classify", classify)
    jobs.run(str(j["id"]), DSN)
    assert signal.getsignal(signal.SIGTERM) in (signal.SIG_IGN, signal.SIG_DFL)
    signal.signal(signal.SIGTERM, signal.SIG_DFL)
    out = jobs.get(c, {"project": pid, "id": str(j["id"])})["job"]
    assert out["state"] == "cancelled"
    revs = _revs(c, pid)
    want = ["v0.pdf", "v1.pdf"] if how == "flag" else ["v0.pdf"]
    assert [r["filename"] for r in revs] == want and all(r["classification"] for r in revs)


def test_cancel_queued_and_bad_input(env):
    from hyperion_extract import jobs
    c, pid, folder = env
    j = jobs.create(c, {"project": pid, "kind": "setup_import", "args": {"folder": folder}})["job"]
    assert jobs.request_cancel(c, {"project": pid, "id": str(j["id"])})["job"]["state"] == "cancelled"
    assert jobs.run(str(j["id"]), DSN) == 1  # never starts
    for bad, msg in [({"project": pid, "kind": "rm -rf"}, "unknown job kind"), ({"project": "NOPE", "kind": "setup_import"}, "unknown project"),
                     ({"project": pid, "kind": "setup_import", "args": {"folder": "/etc"}}, "must be inside")]:
        with pytest.raises(jobs.JobError, match=msg):
            jobs.create(c, bad)
