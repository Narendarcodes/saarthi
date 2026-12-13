"""Spec 02: project identity facts (AC2.1), Ask log entry validation (AC2.11), activity tool contract (AC2.10).
Synthetic text only (no NHAI data)."""
import pytest

from hyperion_extract import activity, project_facts as PF
from hyperion_extract import tools as T

COVER = ("Consultancy Services for Preparation of DPR for Upgradation of Existing 2-Lane to 6-Lane of Alpha Border - Beta - Gamma "
         "Section of NH-999X in Examplestate DRAFT DPR (MAIN REPORT) MARCH 2031 Prepared & Submitted By Example Engineers (P) Ltd. "
         "in association with Sample Labs India")
HEADER = ("Upgradation of Existing 2-Lane to 6-Lane of Alpha Border - Beta - Gamma Section of NH-999X "
          "(Design Chainage km 10+250 to km 42+900) in the State of Examplestate DRAFT DETAILED PROJECT REPORT 9 1. Introduction")
TABLE = "Table 2-2 Key Features Attributes Details NH No. NH-999X Origin- Destination Alpha Border (Beta) \u2013 Gamma Major Towns Beta"
PROPOSAL = "6.1 Proposed Alignment ... The design length of the proposed highway alignment is 32.650 km. The project highway"


def by_key(facts):
    return {f["fact_key"]: f for f in facts}


def test_identity_facts_with_pages_and_quotes():
    f = by_key(PF.extract_identity([(0, COVER), (8, HEADER), (10, TABLE), (25, PROPOSAL)]))
    assert f["project.lanes_existing"]["value"] == "2" and f["project.lanes_proposed"]["value"] == "6"
    assert f["project.nh_no"]["value"] == "NH-999X" and f["project.nh_no"]["page_index"] == 0
    assert (f["project.from"]["value"], f["project.to"]["value"]) == ("Alpha Border (Beta)", "Gamma")
    assert f["project.from"]["page_index"] == 10
    assert (f["project.chainage_start"]["value"], f["project.chainage_end"]["value"]) == ("10+250", "42+900")
    assert f["project.chainage_start"]["page_index"] == 8
    assert f["project.state"]["value"] == "Examplestate"
    assert f["project.design_length"]["value"] == "32.650" and f["project.design_length"]["unit"] == "km"
    assert f["project.report_stage"]["value"] == "Draft DPR (Main Report)" and f["project.report_date"]["value"] == "March 2031"
    assert f["project.consultant"]["value"] == "Example Engineers (P) Ltd. in association with Sample Labs India"
    # every value carries the sentence it was read from
    for x in f.values():
        assert x["value"].split(" ")[0].strip("()").lower() in x["quote"].lower(), x


def test_missing_values_are_not_guessed():
    f = by_key(PF.extract_identity([(0, "Upgradation of Existing 2-Lane to 4-Lane of somewhere in a state")]))
    assert set(f) == {"project.lanes_existing", "project.lanes_proposed"}
    assert PF.extract_identity([]) == []
    assert PF.extract_identity([(3, "No project words here at all.")]) == []


def test_first_page_wins():
    f = by_key(PF.extract_identity([(2, "in the State of Firststate and"), (5, "in the State of Secondstate")]))
    assert f["project.state"]["value"] == "Firststate" and f["project.state"]["page_index"] == 2


def test_ask_log_entry_validates_and_bounds():
    e = activity.ask_log_entry({"project": "P1", "question": " Why? ", "reviewer": "Officer A", "answer": "x" * 5000, "mode": "tools",
                                "sources": [{"doc": "Report.pdf", "page": 3, "doc_id": "abc"}, {"page": 2}, "bad"] + [{"doc": f"d{i}", "page": i} for i in range(40)],
                                "ms": 812.4, "tokens": None, "tools": ["dpr_findings"]})
    v = e["value"]
    assert e["project"] == "P1" and e["reviewer"] == "Officer A" and v["question"] == "Why?"
    assert len(v["answer"]) == 1200 and v["mode"] == "tools" and v["ms"] == 812 and v["tokens"] is None
    assert v["sources"][0] == {"doc": "Report.pdf", "page": 3, "doc_id": "abc"} and len(v["sources"]) <= activity.MAX_SOURCES
    assert all(s.get("doc") for s in v["sources"])
    for bad in ({"question": "q", "reviewer": "r"}, {"project": "p", "reviewer": "r"}, {"project": "p", "question": "q"}):
        with pytest.raises(activity.AskLogError):
            activity.ask_log_entry(bad)
    assert activity.ask_log_entry({"project": "p", "question": "q", "reviewer": "r", "mode": "nonsense"})["value"]["mode"] == "tools"


class FakeConn:
    def __init__(self):
        self.calls, self.commits, self.rollbacks = [], 0, 0

    def execute(self, sql, params=()):
        self.calls.append((sql, list(params or ())))
        return self

    def fetchall(self):
        return []

    def fetchone(self):
        return {"s": None, "f": None, "n": 0, "ok": 0}

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


def test_activity_is_read_only_and_ask_log_writes():
    assert "dpr_activity" in T.TOOLS and "dpr_activity" not in T.WRITES
    assert "dpr_ask_log" in T.TOOLS and "dpr_ask_log" in T.WRITES
    c = FakeConn()
    out = T.run_tool(c, "dpr_activity", {"project": "P1"})
    assert out == {"project": "P1", "events": [], "telemetry": [], "counts": {"events": 0, "telemetry": 0}}
    assert c.commits == 0 and c.rollbacks == 1
    assert all(sql.lstrip().upper().startswith("SELECT") for sql, _ in c.calls)
    assert any("target_type='ask'" in sql for sql, _ in c.calls)
    with pytest.raises(T.ToolError):
        T.run_tool(FakeConn(), "dpr_ask_log", {"project": "P1", "question": "", "reviewer": "r"})


def test_ask_log_entry_keeps_thumbs_vote():
    base = {"project": "P1", "question": "Why?", "reviewer": "Officer A"}
    assert activity.ask_log_entry({**base, "feedback": {"vote": "up", "at": "x"}})["value"]["feedback"] == {"vote": "up"}
    assert activity.ask_log_entry({**base, "feedback": {"vote": "meh"}})["value"]["feedback"] is None
    assert activity.ask_log_entry(base)["value"]["feedback"] is None
