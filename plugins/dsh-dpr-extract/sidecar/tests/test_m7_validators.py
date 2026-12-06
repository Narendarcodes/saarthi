from types import SimpleNamespace as T

from hyperion_extract import validators as V


def test_chainage_lengths_and_continuity():
    rows = [{"sr": 1, "from": "10+000", "to": "10+500", "length": "500"},
            {"sr": 2, "from": "10+500", "to": "11+300", "length": "790"},   # wrong length
            {"sr": 3, "from": "11+350", "to": "11+600", "length": "250"}]    # gap
    checks = {f.check for f in V.check_chainage_lengths(rows)}
    assert checks == {"length_vs_chainage", "chainage_continuity"}


def test_row_and_column_totals():
    rows = [{"sr": 19, "lhs": "300", "rhs": "-", "total": "300"},
            {"sr": 20, "lhs": "-", "rhs": "200", "total": "250"}]
    f = V.check_row_total(rows)
    assert len(f) == 1 and f[0].evidence["row"] == 20
    assert V.check_total([100, 200], 300, "x") == []
    assert V.check_total([100, 200], 350, "x")


def test_cumulative_msa_catches_dropped_digit():
    years, tot = ["2040", "2041", "2042"], ["1.10", "1.20", "1.30"]
    assert V.check_cumulative(years, tot, ["8.70", "9.90", "11.20"]) == []
    bad = V.check_cumulative(years, tot, ["8.70", "9.90", "1.20"])
    assert bad and bad[0].severity == "Critical"


def test_vdf_swap():
    a = {"LCV": "4.321", "Bus": "0.123", "2-Axle": "1.500"}
    b = {"LCV": "0.123", "Bus": "4.321", "2-Axle": "1.500"}
    f = V.check_vdf_consistency(a, b, "TR", "PV")
    assert [x.check for x in f] == ["vdf_swap"]


def test_year_range_and_title():
    assert V.check_year_ranges("2040 to 2044 and 2064 to 2044")[0].evidence["printed"] == "2064 to 2044"
    assert V.check_title_vs_drawing("RE WALL WITHOUT CONNECTING ROAD", ["CONNECTING ROAD"])
    assert not V.check_title_vs_drawing("RE WALL WITHOUT CONNECTING ROAD", ["CARRIAGEWAY"])


def test_structure_labels():
    toks = [T(text="50+250", bbox=[0.5, 0.5, 0.52, 0.51]), T(text="P.C", bbox=[0.5, 0.52, 0.51, 0.53]),
            T(text="50+250", bbox=[0.2, 0.8, 0.22, 0.81]), T(text="TYPE: HPC", bbox=[0.2, 0.79, 0.23, 0.8])]
    f = V.check_structure_labels(toks, "50+250")
    assert f and f[0].evidence["labels"] == ["HPC", "P.C"]


def test_required_fields():
    assert V.check_required_fields("VDF LDF MSA growth design period") == []
    assert V.check_required_fields("VDF only")[0].evidence["missing"]
