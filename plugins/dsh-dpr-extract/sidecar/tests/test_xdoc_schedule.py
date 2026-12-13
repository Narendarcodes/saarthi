"""XDOC-SCH-01 (DPR vs Schedule structure counts, owner 13 Dec 2026) on synthetic values only (no NHAI data)."""
import pymupdf

from hyperion_extract import structures as S
from hyperion_extract import xdoc as X


def _d(t, c):
    return {"type": t, "count": c, "doc": "main_report", "table": "Table 9-9"}


def _s(t, c):
    return {"type": t, "count": c, "doc": "schedule_b", "table": "para 1.1"}


def test_structure_type_canonical_names():
    assert X.structure_type("Box Culverts") == X.structure_type("Box Culvert") == "Box Culvert"
    assert X.structure_type("VUP") == X.structure_type("Vehicular\nUnderpass") == "Vehicular Underpass (VUP)"
    assert X.structure_type("LVUP") == X.structure_type("Light Vehicular Underpass") == "Light Vehicular Underpass (LVUP)"
    assert X.structure_type("PUP") == X.structure_type("Pedestrian Underpass")
    assert X.structure_type("FOB") == X.structure_type("Foot Over Bridge")
    assert X.structure_type("Light Vehicular Underpass") != X.structure_type("Vehicular Underpass")
    assert X.structure_type("Pedestrian/Cattle Underpass") not in {X.structure_type("PUP"), X.structure_type("CUP")}
    assert X.structure_type("Elephant crossing") == "Elephant Crossing"


def test_structure_count_parsing():
    assert [X.structure_count(v) for v in ("95 Nos.", "02", "7", "-", "Nil", "", None, "06 No")] == [95, 2, 7, 0, 0, 0, 0, 6]
    assert X.structure_count("about 5") is None


def test_match_and_mismatch_one_result_per_type_dpr_first():
    dpr = [_d("Flyover", "02 Nos."), _d("Box Culvert", "95 Nos."), _d("Pipe Culvert", "22 Nos.")]
    sch = [_s("Box Culverts", "92"), _s("Flyover", "02"), _s("Pipe Culverts", "22")]
    r = X.check_counts_vs_schedule(dpr, sch)
    assert [(x["type"], x["state"]) for x in r] == [("Flyover", "Passed"), ("Box Culvert", "Failed"), ("Pipe Culvert", "Passed")]
    box = r[1]
    assert (box["dpr"], box["schedule"], box["severity"]) == (1, 0, "Major")
    assert box["counts"] == {"dpr": "95 Nos.", "schedule": "92"}
    assert box["message"] == "Box Culvert: DPR Main Report Table 9-9 states 95 Nos.; Schedule B para 1.1 states 92"


def test_type_on_one_side_only_and_nil_rows():
    dpr = [_d("Minor Bridge", "30 Nos."), _d("Flyover", "-")]
    sch = [_s("Minor Bridge", "30"), _s("Canal Syphon", "02"), _s("ROB", "-"), _s("Flyover", "-")]
    r = X.check_counts_vs_schedule(dpr, sch)
    assert [(x["type"], x["state"]) for x in r] == [("Minor Bridge", "Passed"), ("Canal Syphon", "Failed")]
    assert r[1]["dpr"] is None and r[1]["schedule"] == 1
    assert r[1]["message"] == "Canal Syphon: Schedule B para 1.1 states 02; DPR Main Report Table 9-9 has no row for it"
    only_dpr = X.check_counts_vs_schedule([_d("Pedestrian Underpass", "11 Nos.")], [_s("Flyover", "2")])
    assert [(x["type"], x["state"], x["schedule"]) for x in only_dpr] == [("Pedestrian Underpass (PUP)", "Failed", None), ("Flyover", "Failed", 0)]


def test_unreadable_count_is_inconclusive_never_passed():
    r = X.check_counts_vs_schedule([_d("VUP", "07 Nos.")], [_s("VUP", "seven")])
    assert r[0]["state"] == "Inconclusive" and "seven" in r[0]["message"]


def test_table_rows_reads_structure_and_total_columns():
    dpr_rows = [["Sr.\nNo.", "Structure", "Retain", "Widening", "Reconstruction", "New\nConstruction", "Total"],
                ["1", "Flyover", "-", "-", "-", "02 Nos.", "02 Nos."],
                ["2", "Vehicular\nUnderpass", "-", "-", "-", "07 Nos.", "07 Nos."]]
    rows, ok = S.table_rows(dpr_rows)
    assert ok and [(r["row_no"], r["type"], r["count"]) for r in rows] == [(1, "Flyover", "02 Nos."), (2, "Vehicular Underpass", "07 Nos.")]
    sch_rows = [["", "Name of the", "", ""], ["Sr. No.", None, "Total Numbers", "Remarks"], [None, "Structure", None, None],
                ["", None, "", ""], ["1", "Flyover", "02", "-"], ["7.", "VUP", "07", "-"], ["8.", "EUP", "-", "-"]]
    rows, ok = S.table_rows(sch_rows)
    assert ok and [(r["row_no"], r["type"], r["count"]) for r in rows] == [(1, "Flyover", "02"), (7, "VUP", "07"), (8, "EUP", "-")]
    assert S.table_rows([["Description", "Main Carriageway"], ["", "GSB"]]) == ([], False)
    assert S.table_rows([["Sr.", "Name", "Length"], ["1", "Bridge", "12"]]) == ([], False)  # no structure/total header


def _ruled_table(page, x0, y0, widths, rows, h=18):
    xs = [x0]
    for w in widths:
        xs.append(xs[-1] + w)
    for i, row in enumerate(rows):
        for j, cell in enumerate(row):
            page.draw_rect(pymupdf.Rect(xs[j], y0 + i * h, xs[j + 1], y0 + (i + 1) * h), color=(0, 0, 0), width=0.8)
            if cell:
                page.insert_text((xs[j] + 3, y0 + i * h + 12), cell, fontsize=9)
    return y0 + len(rows) * h


def test_read_document_finds_caption_table_and_continuation(tmp_path):
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "Table 9-9 Proposed improvement to structures along project road", fontsize=10)
    _ruled_table(p, 60, 80, [40, 160, 90], [["Sr.", "Structure", "Total"], ["1", "Box Culvert", "95 Nos."], ["2", "Major Bridge", "06 Nos."]])
    doc.save(str(tmp_path / "mr.pdf"))
    mr = S.read_document(tmp_path / "mr.pdf", "main_report")
    assert [(r["page"], r["table"], r["type"], r["count"], r["needle"]) for r in mr] == [
        (0, "Table 9-9", "Box Culvert", "95 Nos.", "95"), (0, "Table 9-9", "Major Bridge", "06 Nos.", "06")]
    assert all(r["bbox"] and 0 <= r["bbox"][0] < r["bbox"][2] <= 1 for r in mr)

    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    _ruled_table(p, 60, 80, [40, 160, 90], [["Sr.", "Design Chainage", "Total Width"], ["1", "1+000", "12"]])  # unrelated table above
    p.insert_text((50, 300), "1.1 A summary of Culverts, Bridges and Structures shall be presented as follows:", fontsize=10)
    hdr = ["Sr. No.", "Name of the Structure", "Total Numbers"]
    _ruled_table(p, 60, 320, [60, 160, 90], [hdr, ["1", "Box Culverts", "92"]])
    p2 = doc.new_page(width=595, height=842)
    _ruled_table(p2, 60, 80, [60, 160, 90], [hdr, ["2", "PUP", "12"]])
    p3 = doc.new_page(width=595, height=842)
    _ruled_table(p3, 60, 80, [60, 160, 90], [hdr, ["1", "Other list", "3"]])  # numbering restarts: not this table
    doc.save(str(tmp_path / "sb.pdf"))
    sb = S.read_document(tmp_path / "sb.pdf", "schedule_b")
    assert [(r["page"], r["table"], r["type"], r["count"]) for r in sb] == [(0, "para 1.1", "Box Culverts", "92"), (1, "para 1.1", "PUP", "12")]
    assert S.doc_role_label("schedule_b") == "Schedule B" and S.doc_role_label("main_report") == "DPR Main Report"


# ------------------------------------------------------------------ locator (model says WHERE; code reads the numbers)
from hyperion_extract import locator as L

TYPES = X.canonical_types()


def _odd_dpr(path):
    """A DPR whose caption and headers are worded unlike the caption path expects: page 1 is unrelated text that
    still mentions structures, the table is on page 2 ("Table 3-1 Bridges and culverts to be built")."""
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "3.1 General: the structures of the project road are described in this chapter.", fontsize=10)
    _ruled_table(p, 60, 80, [40, 160, 90], [["Sl.", "Design Chainage", "Width"], ["1", "1+000", "12"]])
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "Table 3-1 Bridges and culverts to be built under the project", fontsize=10)
    _ruled_table(p, 60, 80, [40, 160, 90], [["Sl.", "Type of work", "Nos. proposed"], ["1", "Box Culvert", "95 Nos."],
                                            ["2", "Road over rail bridge", "01 No."]])
    doc.save(str(path))
    return path


def _fake(answer, seen=None):
    def llm(messages):
        if seen is not None:
            seen.append(messages)
        if isinstance(answer, Exception):
            raise answer
        return __import__("json").dumps(answer)
    return llm


GOOD = {"found": True, "page": 2, "table_label": "Table 3-1", "name_column": "Type of work", "total_column": "Nos. proposed",
        "rows": [{"label": "Box Culvert", "type": "Box Culvert", "count": 999},  # a number from the model is never used
                 {"label": "Road over rail bridge", "type": "Road Over Bridge (ROB)"}]}


def test_bm25_ranks_the_table_page_first():
    pages = ["traffic survey volume count", "summary of culverts bridges and structures total numbers", "pavement design"]
    assert L.bm25(pages, "summary culverts bridges structures total numbers")[0][0] == 1
    hits = L.retrieve(None, None, "summary culverts bridges structures", pages, k=2)
    assert hits[0]["page"] == 1 and hits[0]["via"] == "bm25-pages" and hits[0]["dense"] is None


def test_validate_accepts_printed_labels_and_rejects_wrong_or_unknown_pages():
    pages = ["intro text", "Table 3-1 Bridges\nType of work Nos. proposed 1 Box\nCulvert 95 Nos.", "next"]
    hits = [{"page": 0}, {"page": 1}]
    loc, why = L.validate({"found": True, "page": 2, "table_label": "Table 3-1", "name_column": "Type of work",
                           "rows": [{"label": "Box Culvert", "type": "Box Culvert"}, ]}, pages, hits, TYPES)
    assert why is None and loc["page"] == 1 and loc["table_label"] == "Table 3-1" and loc["mapping"] == {"box culvert": "Box Culvert"}
    assert loc["hints"] == {"name_column": "Type of work"}
    assert L.validate({"found": True, "page": 1, "rows": [{"label": "Box Culvert", "type": "Box Culvert"}]}, pages, hits, TYPES)[1] \
        == "none of the row labels is printed on p.1"
    assert L.validate({"found": True, "page": 2, "rows": [{"label": "Box Culvert"}, {"label": "Pier cap"}]}, pages, hits, TYPES)[1] \
        == "row labels not printed on p.2-4: Pier cap"
    assert "not one of the retrieved" in L.validate({"found": True, "page": 3, "rows": [{"label": "next"}]}, pages, hits, TYPES)[1]
    assert "does not exist" in L.validate({"found": True, "page": 9, "rows": [{"label": "x"}]}, pages, hits, TYPES)[1]
    assert L.validate({"found": False}, pages, hits, TYPES)[0] is None
    loc, _ = L.validate({"found": True, "page": 2, "table_label": "Table 9-9", "rows": [{"label": "Box Culvert", "type": "Bridge-ish"}]}, pages, hits, TYPES)
    assert loc["mapping"] == {"box culvert": "other"} and loc["table_label"] is None  # unknown type / unprinted label dropped


def test_caption_worded_differently_caption_path_fails_locator_succeeds(tmp_path):
    pdf = _odd_dpr(tmp_path / "odd.pdf")
    assert S.read_document(pdf, "main_report") == []  # caption path: not found
    seen = []
    rows, prov = S.locate_and_read(pdf, "main_report", _fake(GOOD, seen))
    assert prov["located_by"] == "llm" and prov["page"] == 2 and prov["table"] == "Table 3-1" and prov["rows_named"] == 2
    assert [(r["page"], r["table"], r["type"], r["count"], r["needle"]) for r in rows] == [
        (1, "Table 3-1", "Box Culvert", "95 Nos.", "95"), (1, "Table 3-1", "Road over rail bridge", "01 No.", "01")]
    assert "canon" not in rows[0] and rows[1]["canon"] == "Road Over Bridge (ROB)"  # model meaning only for an unknown label
    assert prov["retrieval"] and all(h["page"] >= 1 for h in prov["retrieval"])
    sys_prompt = seen[0][0]["content"]
    assert "Never compute" in sys_prompt and "[p.2]" in seen[0][1]["content"]
    # the canonical meaning lets the ROB row meet the Schedule's ROB row
    dpr = [{**_d(r["type"], r["count"]), **({"canon": r["canon"]} if r.get("canon") else {})} for r in rows]
    res = X.check_counts_vs_schedule(dpr, [_s("Box Culverts", "92"), _s("ROB", "1")])
    assert [(x["type"], x["state"]) for x in res] == [("Box Culvert", "Failed"), ("Road Over Bridge (ROB)", "Passed")]


def test_model_pointing_at_wrong_page_is_rejected_and_caption_is_used(tmp_path):
    doc = pymupdf.open()
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "General notes on structures and culverts of the road", fontsize=10)
    p = doc.new_page(width=595, height=842)
    p.insert_text((50, 60), "Table 9-9 Proposed improvement to structures along project road", fontsize=10)
    _ruled_table(p, 60, 80, [40, 160, 90], [["Sr.", "Structure", "Total"], ["1", "Box Culvert", "95 Nos."]])
    doc.save(str(tmp_path / "mr.pdf"))
    wrong = {"found": True, "page": 1, "rows": [{"label": "Box Culvert", "type": "Box Culvert"}]}
    rows, prov = S.locate_and_read(tmp_path / "mr.pdf", "main_report", _fake(wrong))
    assert prov["located_by"] == "caption" and prov["llm"]["rejected"].startswith("none of the row labels is printed on p.1; retry: ")
    assert [(r["page"], r["table"], r["count"]) for r in rows] == [(1, "Table 9-9", "95 Nos.")]
    rows2, prov2 = S.locate_and_read(tmp_path / "mr.pdf", "main_report", _fake({**wrong, "page": 2}))
    assert prov2["located_by"] == "llm" and [(r["page"], r["table"], r["count"]) for r in rows2] == [(1, "Table 9-9", "95 Nos.")]


def test_unreachable_model_falls_back_and_neither_gives_a_reason(tmp_path):
    pdf = _odd_dpr(tmp_path / "odd.pdf")
    rows, prov = S.locate_and_read(pdf, "main_report", _fake(OSError("down")))
    assert rows == [] and prov["located_by"] is None and prov["reason"] == "locator: model call failed: OSError; caption not found"
    rows, prov = S.locate_and_read(pdf, "main_report", None, llm_off="no model configured")
    assert rows == [] and prov["reason"] == "locator: no model configured; caption not found"


def test_locator_off_unless_r5_allows_a_remote_model(monkeypatch, tmp_path):
    monkeypatch.setenv("HYPERION_LLM_BASE_URL", "https://api.example.com/v1")
    monkeypatch.setenv("HYPERION_LLM_MODEL", "m")
    monkeypatch.setenv("HYPERION_SETTINGS_FILE", str(tmp_path / "s.json"))
    monkeypatch.delenv("SAARTHI_ALLOW_REMOTE_LLM", raising=False)
    assert L.default_llm()[0] is None and "not allowed" in L.default_llm()[1]
    (tmp_path / "s.json").write_text('{"llm": {"user": {"allowRemote": true}}}')
    assert L.default_llm()[0] is None
    monkeypatch.setenv("SAARTHI_ALLOW_REMOTE_LLM", "1")
    assert L.default_llm()[0] is not None
    monkeypatch.setenv("HYPERION_LLM_BASE_URL", "http://127.0.0.1:8080/v1")
    monkeypatch.delenv("SAARTHI_ALLOW_REMOTE_LLM")
    assert L.default_llm()[0] is not None  # a local model needs no remote opt-in
