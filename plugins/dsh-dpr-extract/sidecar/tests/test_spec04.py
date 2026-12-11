"""Spec 04 AC4.1-4.5: Knowledge Base import (IRC / MoRTH), parse report, expert rule review."""
import os
import uuid

import pymupdf
import pytest

from hyperion_extract import kb_import


def _pdf(path, pages):
    d = pymupdf.open()
    for lines in pages:
        p = d.new_page()
        y = 60
        for l in lines:
            p.insert_text((60, y), l, fontsize=9)
            y += 14
    d.save(path)
    return path


def _irc(path, code="IRC:58-2015"):
    return _pdf(path, [[f"{code}", "GUIDELINES FOR THE DESIGN OF PLAIN JOINTED RIGID PAVEMENTS", "(Fourth Revision)"],
                       ["1. INTRODUCTION", "1.1 Scope", "These guidelines shall apply to rigid pavements.", "2. DESIGN",
                        "2.1 Thickness", "The slab thickness shall not be less than 150 mm.", "Table 2.1 Minimum thickness",
                        "2.2 Stress", "The flexural stress shall be computed as", "(2.1)"]])


def _morth(path):
    return _pdf(path, [["Government of India", "Ministry of Road Transport & Highways",
                        "SPECIFICATIONS FOR ROAD AND BRIDGE WORKS", "(Fifth Revision)", "2013"],
                       ["101 DEFINITIONS", "The following terms shall have the meaning", "102 ABBREVIATIONS", "102.1 General",
                        "Abbreviations used in these specifications", "103 MATERIALS"]])


def test_identify_irc_and_morth(tmp_path):
    i = kb_import.identify(pymupdf.open(_irc(tmp_path / "a.pdf")), "IRC")
    assert i["edition"] == "IRC:58-2015" and "Rigid" in i["title"]
    m = kb_import.identify(pymupdf.open(_morth(tmp_path / "m.pdf")), "MoRTH")
    assert m["edition"] == "MoRTH:SRBW-2013" and m["revision_note"] == "Fifth Revision"
    assert kb_import.identify(pymupdf.open(_irc(tmp_path / "b.pdf")), "MoRTH")["edition"] is None


def test_parse_counts(tmp_path):
    cl = kb_import.parse(pymupdf.open(_irc(tmp_path / "a.pdf")), "IRC")
    nos = [c.no for c in cl]
    assert {"1.1", "2.1", "2.2"} <= set(nos)
    mc = kb_import.parse(pymupdf.open(_morth(tmp_path / "m.pdf")), "MoRTH")
    assert [c.no for c in mc] == ["101", "102", "102.1", "103"]


def test_bad_inputs(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_IMPORT_ROOT", str(tmp_path))
    with pytest.raises(kb_import.KbError):
        kb_import.ingest(None, {"issuer": "BIS", "edition": "x", "pdf": "x"})
    with pytest.raises(kb_import.KbError):
        kb_import.ingest(None, {"issuer": "IRC", "edition": "IRC:58-2015", "pdf": "/etc/passwd"})


@pytest.mark.skipif(not os.environ.get("HYPERION_TEST_DSN"), reason="needs Postgres")
def test_ingest_and_rule_review(tmp_path, monkeypatch):
    import psycopg
    from psycopg.rows import dict_row
    from hyperion_extract import db
    monkeypatch.setenv("HYPERION_IMPORT_ROOT", str(tmp_path))
    code = f"IRC:{900 + uuid.uuid4().int % 99}-2015"
    pdf = _irc(tmp_path / "irc.pdf", code)
    with psycopg.connect(os.environ["HYPERION_TEST_DSN"], row_factory=dict_row) as c:
        db.migrate(c)
        with pytest.raises(kb_import.KbError, match="edition mismatch"):
            kb_import.ingest(c, {"issuer": "IRC", "edition": "IRC:58-2015", "pdf": str(pdf)})
        out = kb_import.ingest(c, {"issuer": "IRC", "edition": code, "pdf": str(pdf)})
        assert out["new"] and out["report"]["clauses"] >= 3 and out["report"]["tables"] == 1
        assert out["report"]["embedder_is_mock"] is True
        assert kb_import.ingest(c, {"issuer": "IRC", "edition": code, "pdf": str(pdf)})["new"] is False
        ov = kb_import.overview(c, None)
        assert any(e["edition"] == code and e["parse_report"]["clauses"] >= 3 for e in ov["editions"])
        rid = "T-" + uuid.uuid4().hex[:6]
        c.execute("INSERT INTO validation.rules (id, version, module, title, card, card_sha256, code_ref, internal_consistency) "
                  "VALUES (%s,'1','T2P','t','{}','x','x',true)", (rid,))
        with pytest.raises(kb_import.KbError, match="reason"):
            kb_import.rule_review(c, {"rule_id": rid, "version": "1", "action": "reject", "reviewer": "E"})
        r = kb_import.rule_review(c, {"rule_id": rid, "version": "1", "action": "accept", "reviewer": "Expert A"})
        assert r["to"] == "expert_confirmed"
        r = kb_import.rule_review(c, {"rule_id": rid, "version": "1", "action": "reject", "reason": "wrong clause", "reviewer": "Expert A"})
        assert r["from"] == "expert_confirmed" and r["to"] == "rejected"
        r = kb_import.rule_review(c, {"rule_id": rid, "version": "1", "action": "accept", "reviewer": "Asha Rao", "reviewer_id": "asha"})
        assert c.execute("SELECT reviewer, reviewer_id FROM validation.review_decisions WHERE id=%s", (r["decision_id"],)).fetchone() == {"reviewer": "Asha Rao", "reviewer_id": "asha"}
        c.rollback()
