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
