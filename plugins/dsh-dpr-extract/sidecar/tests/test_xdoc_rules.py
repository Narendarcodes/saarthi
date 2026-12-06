"""TCS-C7, XDOC-01, XDOC-02 on synthetic values only (no NHAI data)."""
from hyperion_extract import xdoc as X

SCHED = [{"sr": 1, "from": "0+000", "to": "1+000", "tcs_id": "TCS-1"},
         {"sr": 2, "from": "1+000", "to": "1+600", "tcs_id": "TCS-1"},
         {"sr": 3, "from": "1+600", "to": "2+400", "tcs_id": "TCS-2"},
         {"sr": 4, "from": "2+400", "to": "3+000", "tcs_id": "TCS-3"}]


def test_tcs_c7_single_row_and_contiguous_run_pass():
    refs = [{"table": "drain", "from": "1+600", "to": "2+400", "tcs_id": "TCS-2"},
            {"table": "drain", "from": "0+000", "to": "1+600", "tcs_id": "TCS-1"},          # run of rows 1-2
            {"table": "median", "from": "1+000", "to": "2+400", "tcs_id": "TCS-1 / TCS-2"}]  # mixed run
    assert X.check_tcs_anchored(refs, SCHED) == []


def test_tcs_c7_mismatched_chainage_fails_with_overlapping_rows():
    refs = [{"table": "drain", "from": "1+650", "to": "2+400", "tcs_id": "TCS-2", "label": "7"}]
    f = X.check_tcs_anchored(refs, SCHED)
    assert len(f) == 1 and f[0].check == "tcs_anchor" and f[0].severity == "Major"
    assert f[0].evidence["overlapping_rows"] == [3] and "do not start and end" in f[0].message


def test_tcs_c7_wrong_id_and_unparseable():
    f = X.check_tcs_anchored([{"from": "2+400", "to": "3+000", "tcs_id": "TCS-9"},
                              {"from": "x", "to": "3+000", "tcs_id": "TCS-3"}], SCHED)
    assert [x.check for x in f] == ["tcs_anchor", "tcs_anchor_parse"]
    assert "no TCS schedule row with that id" in f[0].message


def test_tcs_c7_run_broken_by_other_id_fails():
    f = X.check_tcs_anchored([{"from": "1+000", "to": "3+000", "tcs_id": "TCS-1"}], SCHED)
    assert f and f[0].evidence["overlapping_rows"] == [2, 3, 4]


def test_xdoc01_reference_differs_is_major():
    stated = [{"type": "VUP", "count": "4", "doc": "schedule_b"}, {"type": "vup", "count": "5", "doc": "main_report", "table": "T6-8"},
              {"type": "VUP", "count": 4, "doc": "patsc"}, {"type": "Minor bridge", "count": "2", "doc": "schedule_b"},
              {"type": "Minor Bridge", "count": "2", "doc": "main_report"}]
    f = X.check_structure_totals(stated)
    assert len(f) == 1 and f[0].severity == "Major" and f[0].evidence["reference"] == 4
    assert "main_report T6-8 states 5" in f[0].message


def test_xdoc01_no_reference_is_minor_without_winner():
    f = X.check_structure_totals([{"type": "PUP", "count": "1", "doc": "main_report"}, {"type": "PUP", "count": "2", "doc": "patsc"}])
    assert len(f) == 1 and f[0].severity == "Minor" and f[0].evidence["reference"] is None


def test_xdoc01_all_agree():
    assert X.check_structure_totals([{"type": "Box culvert", "count": "9", "doc": d} for d in ("schedule_b", "main_report", "patsc")]) == []


def test_xdoc02_summary_vs_rows():
    sums = [{"group": "S-B 7.7", "type": "VUP", "count": "3", "doc": "schedule_b"},
            {"group": "S-B 7.7", "type": "PUP", "count": "1", "doc": "schedule_b"},
            {"group": "MR T6-8", "type": "VUP", "count": "2", "doc": "main_report"}]
    rows = [{"group": "S-B 7.7", "type": "VUP"}, {"group": "S-B 7.7", "type": "VUP"}, {"group": "S-B 7.7", "type": "PUP"},
            {"group": "MR T6-8", "type": "VUP"}, {"group": "MR T6-8", "type": "VUP"}, {"group": "MR T6-8", "type": "VUP"}]
    f = X.check_summary_counts(sums, rows)
    assert [(x.evidence["summary"], x.severity, x.evidence["stated"], x.evidence["listed"]) for x in f] == [(0, "Major", 3, 2), (2, "Minor", 2, 3)]


def test_xdoc02_unparseable_and_zero_rows():
    f = X.check_summary_counts([{"group": "G", "type": "FOB", "count": "nil"}, {"group": "G", "type": "ROB", "count": "1"}], [])
    assert [x.check for x in f] == ["summary_parse", "summary_count"]
