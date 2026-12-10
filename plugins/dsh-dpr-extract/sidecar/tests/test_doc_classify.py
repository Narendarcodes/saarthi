"""Spec 03 AC3.1-3.5: document classifier."""
import os

import pytest

from hyperion_extract.doc_classify import classify, classify_text


def test_renamed_file_uses_title():
    r = classify_text("vol1.pdf", ["NH 753B\nTRAFFIC SURVEY REPORT\nAADT and PCU counts", "", ""])
    assert r["doc_type"] == "traffic_report" and r["status"] == "classified"
    assert r["evidence"][0]["page"] == 1 and "TRAFFIC SURVEY REPORT" in r["evidence"][0]["quote"]


def test_title_beats_filename():
    r = classify_text("Schedule A.pdf", ["NH 753B\nPAVEMENT DESIGN REPORT\nDesign traffic in msa, subgrade CBR per IRC:37-2018", "", ""])
    assert r["doc_type"] == "pavement_report"


def test_schedules_distinguished():
    for letter in "abcd":
        r = classify_text("x.pdf", [f"SCHEDULE - {letter.upper()}\n(See Clause 2.1) Detailed project report", "", ""])
        assert r["doc_type"] == f"schedule_{letter}", (letter, r)


def test_scanned_pdf_needs_officer():
    r = classify_text("NH 753B Traffic Survey Report.pdf", ["", "", ""])
    assert r["doc_type"] == "traffic_report" and r["status"] == "needs_officer"
    assert r["basis"].startswith("file name only")


def test_unknown_document():
    r = classify_text("minutes.pdf", ["Minutes of the meeting held on 3 March with the consultant regarding land", "", ""])
    assert r["doc_type"] == "other" and r["status"] == "needs_officer"


@pytest.mark.skipif(not os.environ.get("HYPERION_DSN"), reason="needs Postgres")
def test_live_nh753b_agrees_with_stored_types():
    import psycopg
    from psycopg.rows import dict_row
    with psycopg.connect(os.environ["HYPERION_DSN"], row_factory=dict_row) as c:
        rows = c.execute("SELECT sd.doc_type, dr.storage_uri FROM core.source_documents sd JOIN core.document_revisions dr "
                         "ON dr.source_document_id=sd.id AND dr.superseded_by IS NULL WHERE sd.project_id='NH753B'").fetchall()
    assert rows
    wrong = [(r["doc_type"], classify(r["storage_uri"])) for r in rows if os.path.exists(r["storage_uri"])
             and classify(r["storage_uri"])["doc_type"] != r["doc_type"]]
    assert not wrong, wrong
