"""Spec 14 engine 1 on a synthetic workbook built in code (no NHAI data)."""
from decimal import Decimal

import pytest

openpyxl = pytest.importorskip("openpyxl")
from hyperion_extract import boq


def _book(tmp_path):
    wb = openpyxl.Workbook()
    a = wb.active
    a.title = "Abs-Drain"
    a.append(["Name of Work"])
    a.append([None, "ABSTRACT"])
    a.append(["Sr. No.", "Quantity", "Unit", "Description of Items", "Rate", "Unit", "Amount"])
    a.append([1, 10, "m", "Drain", 5, "m", "=B4*E4"])      # row 4: OK (cached value set below)
    a.append([2, 3, "m", "Cover", 7, "m", 25])            # row 5: typed and wrong (3*7=21)
    a.append([None, "Total Rs.", None, None, None, None, "=SUM(G4:G5)"])
    t = wb.create_sheet("TCS Schedule")
    t.append(["Sr", "From", "To", "Length", "TCS"])
    t.append([1, 1000, 1500, "=C2-B2", "TCS-1"])
    t.append([2, 1500, 2000, "=C3-B3", "TCS-2"])
    r = wb.create_sheet("RECAP (EPC)")
    r.append(["Sr", "Description", "Amount", "", "", "Old", "Diff"])
    r.append([]); r.append([])
    r.append([1, "Drains", "='Abs-Drain'!G6", None, None, 70, "=C4-F4"])
    r.append([2, "Misc", 30, None, None, 30, "=C5-F5+C4"])
    r.append([None, "Total Civil Cost:", "=SUM(C4:C5)"])
    r.append([None, "Labour Cess @ 1%", "=C6*1%"])
    r.append([None, "Utility", "=500000000/1.18"])
    p = tmp_path / "w.xlsx"
    wb.save(p)
    # openpyxl writes no cached values; emulate Excel's cache by writing a values twin and loading it as `v`.
    v = openpyxl.load_workbook(p)
    v["Abs-Drain"]["G4"] = 50; v["Abs-Drain"]["G6"] = 75
    v["TCS Schedule"]["D2"] = 500; v["TCS Schedule"]["D3"] = 500
    v["RECAP (EPC)"]["C4"] = 75; v["RECAP (EPC)"]["C6"] = 105; v["RECAP (EPC)"]["C7"] = 1.05
    pv = tmp_path / "v.xlsx"
    v.save(pv)
    return p, pv


def _run(tmp_path, monkeypatch, **kw):
    p, pv = _book(tmp_path)
    real = boq.open_book

    def fake(path):
        b = real(path)
        b.v = openpyxl.load_workbook(pv)
        return b
    monkeypatch.setattr(boq, "open_book", fake)
    return boq.run(str(p), **kw)


def by(s, cid):
    return next(c for c in s["checks"] if c["check"] == cid)


def test_lengths_short_and_gaps(tmp_path, monkeypatch):
    s = _run(tmp_path, monkeypatch, design_m=1500, coverage=(1000, 2500),
             pdf_rows=[{"from_m": "1000", "to_m": "1500"}, {"from_m": "1500", "to_m": "2500"}])
    assert by(s, "BOQ-L1")["computed"]["short_m"] == "500"
    assert by(s, "BOQ-L2")["state"] == "Failed" and by(s, "BOQ-L2")["computed"]["unmatched"] == ["'TCS Schedule'!B3"]
    assert by(s, "BOQ-L3")["computed"]["gaps"] == [{"from_m": "2000", "to_m": "2500", "length_m": "500"}]
    assert by(s, "BOQ-L4")["computed"]["dependents"] == {}


def test_arith_and_recap(tmp_path, monkeypatch):
    s = _run(tmp_path, monkeypatch)
    a1 = by(s, "BOQ-A1")
    assert a1["computed"]["failed"] == ["'Abs-Drain'!G5"]
    bad = next(i for i in s["items"] if i["amount_ref"] == "'Abs-Drain'!G5")
    assert bad["recomputed"] == "21.00" and "typed value" in bad["message"]
    assert by(s, "BOQ-A4")["state"] == "Passed"
    assert by(s, "BOQ-A5")["computed"]["addons"][0]["recomputed"] == "1.05"
    assert [c["ref"] for c in by(s, "BOQ-A6")["computed"]["cells"]] == ["'RECAP (EPC)'!G5"]
    assert any("typed constant" in f["flag"] for f in by(s, "BOQ-A7")["computed"]["flags"])


def test_engine2_workbook_has_formulas(tmp_path, monkeypatch):
    s = _run(tmp_path, monkeypatch, design_m=1000)
    out = boq.build_checks_xlsx(s, str(tmp_path / "c.xlsx"))
    w = openpyxl.load_workbook(out)
    assert w["Items"]["E2"].value == "=B2*C2" and w["Lengths"]["G1"].value.startswith("=SUM(")


def test_r2_second_check_not_run_is_provisional(tmp_path, monkeypatch):
    """R2 (owner 13 Dec 2026): without engine 2 (LibreOffice missing or failed) no BOQ-A*/L1 result reads as final."""
    import copy
    s = _run(tmp_path, monkeypatch, design_m=1000)
    before = {c["check"]: c["state"] for c in s["checks"]}
    assert before["BOQ-A1"] == "Failed" and before["BOQ-A4"] == "Passed"
    for e2 in (None, {"agree": None, "error": "HYPERION_DSOFFICE_DIR not set; engine 2 not run"}):
        t = copy.deepcopy(s)
        t["engine2"] = e2
        boq.apply_engine2(t)
        boq.apply_engine2(t)  # idempotent (dpr_boq_findings applies it on every read)
        for cid in ("BOQ-A1", "BOQ-A4", "BOQ-L1"):
            c = by(t, cid)
            assert c["state"] == boq.PROVISIONAL and c["computed"]["deterministic_outcome"] == before[cid]
            assert c["message"].count("[SECOND_CHECK_NOT_RUN]") == 1
        assert by(t, "BOQ-L4")["state"] == before["BOQ-L4"]  # engine 2 does not recompute L4
    ok = copy.deepcopy(s)
    ok["engine2"] = {"agree": True, "numbers_compared": 5, "mismatch_count": 0}
    assert {c["check"]: c["state"] for c in boq.apply_engine2(ok)["checks"]} == before
    bad = copy.deepcopy(s)
    bad["engine2"] = {"agree": False, "numbers_compared": 5, "mismatch_count": 1}
    assert by(boq.apply_engine2(bad), "BOQ-A4")["state"] == "Review required"


def test_rejects_non_xlsx(tmp_path):
    p = tmp_path / "x.xlsm"
    p.write_bytes(b"x")
    with pytest.raises(ValueError):
        boq.open_book(str(p))


def test_cell_window_and_outline():
    w = boq.cell_window("'Abs-Toll'!G12")
    assert w == {"sheet": "Abs-Toll", "cited": "G12", "range": "A8:H16"}
    assert boq.cell_window("'TCS Schedule'!B7")["range"] == "A3:H11"
    assert boq.cell_window("'O''Brien'!J2:K3") == {"sheet": "O'Brien", "cited": "J2:K3", "range": "A1:K7"}
    for bad in ("project.design_length", "'S'!B9:A1", "'S'!A1:A99", "=1+1"):
        with pytest.raises(ValueError):
            boq.cell_window(bad)
    o = boq.outline_px({"x": 0, "y": 290, "width": 1664, "height": 252}, {"x": 1100, "y": 400, "width": 120, "height": 28}, 2496)
    assert o == {"x": 1650.0, "y": 165.0, "width": 180.0, "height": 42.0}


def test_render_copy_unhides_sheets_and_keeps_cells(tmp_path):
    import zipfile
    src, _ = _book(tmp_path)
    wb = openpyxl.load_workbook(src)
    wb["TCS Schedule"].sheet_state = "hidden"
    wb["Abs-Drain"].sheet_view.view = "pageBreakPreview"
    hid = tmp_path / "hidden.xlsx"
    wb.save(hid)
    out = boq.render_copy(str(hid), str(tmp_path / "copy.xlsx"))
    c = openpyxl.load_workbook(out)
    assert c["TCS Schedule"].sheet_state == "visible"
    assert c["Abs-Drain"].sheet_view.view in (None, "normal")  # attribute removed = Excel default (normal)
    with zipfile.ZipFile(hid) as a, zipfile.ZipFile(out) as b:
        names = [n for n in a.namelist() if n not in ("xl/workbook.xml",) and not n.startswith("xl/worksheets/sheet")]
        assert all(a.read(n) == b.read(n) for n in names)
    cached = [r for r in openpyxl.load_workbook(hid, data_only=True)["Abs-Drain"].iter_rows(values_only=True)]
    assert [r for r in c["Abs-Drain"].iter_rows(values_only=True)] == cached  # saved values kept
    assert not any(str(v).startswith("=") for r in c["Abs-Drain"].iter_rows(values_only=True) for v in r)  # formulas dropped


def test_render_copy_keeps_saved_error_text(tmp_path):
    import re
    import zipfile
    src = tmp_path / "e.xlsx"
    openpyxl.Workbook().save(src)
    with zipfile.ZipFile(src) as z:
        parts = {n: z.read(n) for n in z.namelist()}
    sheet = next(n for n in parts if n.startswith("xl/worksheets/sheet"))
    parts[sheet] = re.sub(rb"<sheetData\s*/>|<sheetData>\s*</sheetData>", b'<sheetData><row r="1"><c r="A1" t="e"><f>E1*B1</f><v>#REF!</v></c></row></sheetData>', parts[sheet])
    with zipfile.ZipFile(src, "w") as z:
        for n, d in parts.items():
            z.writestr(n, d)
    out = boq.render_copy(str(src), str(tmp_path / "c.xlsx"))
    with zipfile.ZipFile(out) as z:
        xml = z.read(sheet)
    assert b'<c r="A1" t="str"><v>#REF!</v></c>' in xml


def test_b2a_office_sources_register_by_sheet_or_slide_count(tmp_path):
    """AC14.1 (sheets as page_count, format=xlsx) and AC14.2 (xlsm / encrypted rejected), without a database."""
    import zipfile
    from hyperion_extract import registry
    p, _ = _book(tmp_path)
    assert registry.office_info(p) == {"format": "xlsx", "page_count": 3}
    xlsm = tmp_path / "m.xlsm"
    xlsm.write_bytes(p.read_bytes())
    with pytest.raises(ValueError, match="macro-enabled"):
        registry.office_info(xlsm)
    enc = tmp_path / "enc.xlsx"
    enc.write_bytes(b"\xd0\xcf\x11\xe0" + b"0" * 64)  # OLE header: how Office stores an encrypted .xlsx
    with pytest.raises(ValueError, match="encrypted"):
        registry.office_info(enc)
    vba = tmp_path / "v.xlsx"
    with zipfile.ZipFile(p) as a, zipfile.ZipFile(vba, "w") as b:
        for n in a.namelist():
            b.writestr(n, a.read(n))
        b.writestr("xl/vbaProject.bin", b"x")
    with pytest.raises(ValueError, match="macros"):
        registry.office_info(vba)
    deck = tmp_path / "d.pptx"
    with zipfile.ZipFile(deck, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        for i in (1, 2):
            z.writestr(f"ppt/slides/slide{i}.xml", "<p:sld/>")
        z.writestr("ppt/slides/_rels/slide1.xml.rels", "<r/>")
    assert registry.office_info(deck) == {"format": "pptx", "page_count": 2}
