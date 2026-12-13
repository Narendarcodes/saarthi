"""Locator hardening (owner 13 Dec 2026): retry with the rejection fed back, self-consistency against a decoy
summary table, ambiguity reported instead of guessed, schema repair-or-reject, audit log. The model is a fake:
these tests never reach Mistral. The page texts are synthetic variants of a DPR structures table (re-worded
caption, renamed and shuffled rows, a 'project at a glance' decoy)."""
import json

from hyperion_extract import locator as L

TYPES = ["Major Bridge", "Minor Bridge", "Box Culvert", "Vehicular Underpass"]
DECOY = "Table 14-1 Project at a Glance\nLength 50 km\nMajor Bridge 6\nMinor Bridge 30\nBox Culvert 95\nToll plaza 1"
DESIGN = ("Table 6-8 Proposed improvement of structures\nStructure Retain Widening Reconstruction New Construction Total\n"
          "Major Bridge 1 2 3 0 6\nMinor Bridge 4 5 6 15 30\nBox Culvert 10 20 30 35 95")
FILLER = "Chapter 3 Traffic surveys and growth rates for the project road"
QUERY = "structures major bridge minor bridge box culvert total"
DESC = "the design-chapter structures table"
ROWS = [{"label": "Major Bridge", "type": "Major Bridge"}, {"label": "Minor Bridge", "type": "Minor Bridge"},
        {"label": "Box Culvert", "type": "Box Culvert"}]


class Fake:
    def __init__(self, *answers):
        self.answers, self.msgs = list(answers), []

    def __call__(self, msg):
        self.msgs.append(msg)
        a = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(a, Exception):
            raise a
        return a if isinstance(a, str) else json.dumps(a)


def _loc(llm, pages, **kw):
    return L.locate(llm, DESC, QUERY, "DPR Main Report", pages, TYPES, target="test", **kw)


def test_retry_feeds_back_the_rejection_and_excludes_the_page(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    pages = [FILLER, DESIGN, FILLER + " culvert"]
    llm = Fake({"found": True, "page": 3, "rows": ROWS}, {"found": True, "page": 2, "rows": ROWS})
    r = _loc(llm, pages)
    assert r["location"]["page"] == 1 and len(r["attempts"]) == 2
    assert not r["attempts"][0]["accepted"] and r["attempts"][1]["accepted"]
    assert "rejected" in llm.msgs[1][1]["content"] and "p.3 is excluded" in llm.msgs[1][1]["content"]
    assert 3 not in r["attempts"][1]["candidates"]
    log = [json.loads(x) for x in (tmp_path / "a.jsonl").read_text().splitlines()]
    assert [e["accepted"] for e in log] == [False, True] and all(e["prompt_hash"] for e in log)


def test_decoy_summary_table_is_beaten_by_the_design_table(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    hint = dict(avoid=["project at a glance"], expect=["retain", "widening", "reconstruction", "new construction", "total"])
    pages = [DECOY, FILLER, FILLER, FILLER, DESIGN]
    llm = Fake({"found": True, "page": 1, "rows": ROWS}, {"found": True, "page": 5, "rows": ROWS})
    r = _loc(llm, pages, **hint)
    assert r["location"]["page"] == 4
    assert "fits the description less well than p.5" in r["attempts"][0]["reason"]
    # decoy alone among the candidates with the excluded phrase: rejected, the model then says not found
    r = _loc(Fake({"found": True, "page": 1, "rows": ROWS}, {"found": False}), [DECOY, FILLER], **hint)
    assert r["location"] is None and r["attempts"][0]["reason"].startswith("p.1 prints a phrase the target excludes")


def test_decoy_without_hints_is_accepted_as_before():
    """No disambiguators on the card: behaviour is the previous one (validation only)."""
    r = _loc(Fake({"found": True, "page": 1, "rows": ROWS}), [DECOY, FILLER, DESIGN])
    assert r["location"]["page"] == 0


def test_two_equal_tables_are_ambiguous_not_guessed(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    llm = Fake({"found": True, "page": 1, "rows": ROWS})
    r = _loc(llm, [DESIGN, FILLER, FILLER, FILLER, DESIGN], expect=["total"])
    assert r["location"] is None and r["ambiguous"] == [1, 5] and r["reason"].startswith("ambiguous")
    assert len(llm.msgs) == 1


def test_neighbour_page_that_only_shares_rows_through_the_table_is_not_a_rival():
    """Live eval 13 Dec 2026: Schedule B p.43 mentions a row and 'reaches' the rest only through p.44's table."""
    before = "7.6 Structures. Major Bridge and Box Culvert details are given below. Total"
    r = _loc(Fake({"found": True, "page": 2, "rows": ROWS}), [before, DESIGN], expect=["total"])
    assert r["location"]["page"] == 1 and r["ambiguous"] is None


def test_schema_repair_and_reject(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    fenced = "```json\n" + json.dumps({"page": "p.2", "rows": ["Major Bridge", "Box Culvert"]}) + "\n```"
    r = _loc(Fake(fenced), [FILLER, DESIGN])
    assert r["location"]["page"] == 1 and r["location"]["mapping"]["box culvert"] == "other"
    r = _loc(Fake("the table is on page 2"), [FILLER, DESIGN])
    assert r["location"] is None and r["reason"].startswith("model reply is not JSON")
    assert L.coerce({"found": True, "page": 2, "rows": "Major Bridge"}) == (None, "rows is not a list")


def test_reworded_caption_and_renamed_shuffled_rows(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    page = ("Abstract of cross-drainage and grade-separated works\nItem Existing to be kept Widened Rebuilt New Total\n"
            "Culverts (box type) 10 20 30 35 95\nBridges - major 1 2 3 0 6\nVUP 0 0 0 2 2")
    rows = [{"label": "Culverts (box type)", "type": "Box Culvert"}, {"label": "Bridges - major", "type": "Major Bridge"},
            {"label": "VUP", "type": "Vehicular Underpass"}, {"label": "Bridges - minor", "type": "Minor Bridge"}]
    r = L.locate(Fake({"found": True, "page": 2, "rows": rows[:3]}), DESC, "culverts bridges major vup total",
                 "DPR", [FILLER, page], TYPES, target="test")
    assert r["location"]["mapping"] == {"culverts (box type)": "Box Culvert", "bridges - major": "Major Bridge", "vup": "Vehicular Underpass"}
    # a row the model invents (not printed) rejects the whole answer
    r = L.locate(Fake({"found": True, "page": 2, "rows": rows}), DESC, "culverts bridges major vup total",
                 "DPR", [FILLER, page], TYPES, target="test", retries=0)
    assert r["location"] is None and "Bridges - minor" in r["reason"]


def test_unreachable_model_is_not_retried(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    llm = Fake(OSError("down"))
    r = _loc(llm, [FILLER, DESIGN])
    assert r["location"] is None and r["reason"] == "model call failed: OSError" and len(llm.msgs) == 1


def test_found_false_stops_without_retry(tmp_path, monkeypatch):
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", str(tmp_path / "a.jsonl"))
    llm = Fake({"found": False})
    assert _loc(llm, [FILLER, DESIGN])["location"] is None and len(llm.msgs) == 1
