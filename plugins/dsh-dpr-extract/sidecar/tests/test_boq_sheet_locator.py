"""BOQ sheet locator (owner 13 Dec 2026): a workbook whose TCS schedule and recap sheets are renamed and laid out
differently is still read; the model names sheet, header row and columns, code validates and reads every value.
The model is a fake: these tests never reach Mistral."""
import json

from openpyxl import Workbook

from hyperion_extract import boq


def _book(tmp_path):
    wb = Workbook()
    t = wb.active
    t.title = "Cross Section Sch"
    t["A1"] = "Typical cross-section schedule"
    for c, h in enumerate(["TCS", "Ch. From (m)", "Ch. To (m)", "Len (m)"], 1):
        t.cell(3, c, h)
    for i, (a, b) in enumerate([(1000, 2500), (2500, 4000), (4000, 5200), (5200, 7000)]):
        t.cell(4 + i, 1, f"TCS-{i + 1}"); t.cell(4 + i, 2, a); t.cell(4 + i, 3, b); t.cell(4 + i, 4, b - a)
    r = wb.create_sheet("Abstract of Cost")
    r["A2"], r["B2"] = "Description", "Amount (Rs)"
    r["A3"], r["B3"] = "Bill 1 Site clearance", 100
    r["A4"], r["B4"] = "Total Civil Cost:", 100
    d = wb.create_sheet("Decoy")
    d["A1"], d["B1"], d["C1"] = "Ch. From (m)", "Ch. To (m)", "Len (m)"
    p = tmp_path / "w.xlsx"
    wb.save(p)
    return str(p)


class Fake:
    def __init__(self, *answers):
        self.answers, self.msgs = list(answers), []

    def __call__(self, msg):
        self.msgs.append(msg)
        return json.dumps(self.answers.pop(0) if len(self.answers) > 1 else self.answers[0])


TCS = {"found": True, "sheet": "Cross Section Sch", "header_row": 3,
       "columns": {"from": "Ch. From (m)", "to": "Ch. To (m)", "length": "Len (m)", "tcs_id": "TCS"}}
RECAP = {"found": True, "sheet": "Abstract of Cost", "header_row": 2, "columns": {"label": "Description", "amount": "Amount (Rs)"}}


def test_renamed_sheets_are_located_and_read_by_code(tmp_path):
    snap = boq.run(_book(tmp_path), llm=Fake(TCS, RECAP))
    assert snap["located"]["tcs"]["located_by"] == "llm" and snap["located"]["tcs"]["cols"] == {"from": 2, "to": 3, "length": 4, "tcs_id": 1}
    assert [(r["from_m"], r["to_m"], r["tcs_id"]) for r in snap["tcs"]][0] == ("1000", "2500", "TCS-1")
    assert snap["tcs"][0]["ref"] == "'Cross Section Sch'!B4"
    assert snap["recap"]["sheet"] == "Abstract of Cost" and snap["recap"]["total"]["ref"] == "'Abstract of Cost'!B4"


def test_decoy_sheet_fails_the_content_check_and_the_retry_finds_the_real_one(tmp_path):
    decoy = {"found": True, "sheet": "Decoy", "header_row": 1, "columns": {"from": "Ch. From (m)", "to": "Ch. To (m)", "length": "Len (m)", "tcs_id": "Ch. From (m)"}}
    llm = Fake(decoy, TCS, RECAP)
    snap = boq.run(_book(tmp_path), llm=llm)
    a = snap["located"]["tcs"]["attempts"]
    assert snap["located"]["tcs"]["sheet"] == "Cross Section Sch" and not a[0]["accepted"] and "fewer than 3 rows" in a[0]["reason"]
    assert "Decoy" not in llm.msgs[1][1]["content"].split("[sheet]")[1:][0][:6]


def test_header_the_model_invents_is_rejected(tmp_path):
    bad = {**TCS, "columns": {**TCS["columns"], "length": "Length of stretch"}}
    snap = boq.run(_book(tmp_path), llm=Fake(bad, {"found": False}))
    assert snap["tcs"] == [] and "header for length not printed in row 3" in snap["located"]["tcs"]["reason"]


def test_no_model_keeps_the_fixed_names(tmp_path):
    snap = boq.run(_book(tmp_path), llm=None)
    assert snap["tcs"] == [] and snap["recap"] is None and "no model allowed" in snap["located"]["tcs"]["reason"]
