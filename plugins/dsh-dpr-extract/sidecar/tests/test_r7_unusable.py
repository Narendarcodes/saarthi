"""R7 (owner 13 Dec 2026): a fact with no usable number ("5-6%", blank) must not crash validation. The affected check
records "Couldn't confirm" (Inconclusive) with a reason; the other checks still run. No DB: record/_facts are faked."""
import itertools

from hyperion_extract import t2p
from hyperion_extract.normalize import norm_number

_id = itertools.count(1)


def fact(code, raw):
    n = norm_number(raw)
    return {"id": next(_id), "parameter_code": code, "raw_value": raw, "normalized_value": n, "filename": "syn.pdf", "pdf_page_index": 0}


FACTS = [
    fact("traffic.vdf.MCV", "4.2"), fact("pavement.vdf.MCV", "4.2"),
    fact("traffic.growth.MCV", "5"), fact("pavement.growth.MCV", "5-6%"),        # unusable growth (T2P-04, T2P-10)
    fact("pavement.growth.LCV", "7"),
    fact("traffic.msa_formula", "365*A*D*F*((1+r)^n-1)/r"), fact("traffic.A", "1000"), fact("traffic.D", "0.5"),
    fact("traffic.F", "4.2"), fact("traffic.r", ""), fact("traffic.n", "20"), fact("pavement.design_msa", "31.4"),  # blank r (T2P-05)
    fact("traffic.msa.year.2027", "1.0"), fact("traffic.msa.cum.2027", "1.0"),
    fact("traffic.msa.year.2028", "NA"), fact("traffic.msa.cum.2028", "2.0"),   # unusable year (T2P-06)
    fact("project.carriageway_type", "two lane two way"), fact("pavement.ldf", "0.5"),
    fact("traffic.design_period", "15"), fact("project.road_category", "NH"),
    fact("traffic.P", "900"), fact("traffic.x", "2"),
]


def _fake_facts(conn, pid, prefix):
    return {f["parameter_code"]: f for f in FACTS if f["parameter_code"] == prefix or f["parameter_code"].startswith(prefix + ".")}


class _Conn:
    def execute(self, sql, *a):
        class R:
            def fetchone(self):
                return {"card": {"table": {"two_lane_two_way": {"ldf": 0.5, "subclause": "4.5.1"}}}}
        return R()


def test_r7_unusable_numbers_are_couldnt_confirm_and_the_run_continues(monkeypatch):
    rec = []
    monkeypatch.setattr(t2p, "_facts", _fake_facts)
    monkeypatch.setattr(t2p, "record", lambda conn, pid, rule, state, msg, ids, **kw: rec.append((rule, state, msg, kw.get("computed"))) or
                        {"run_id": len(rec), "finding_id": len(rec), "state": state})
    monkeypatch.setattr(t2p, "resolve_irc37", lambda conn, pid: {"outcome": "APPLICABLE", "reason": "syn", "applicability_id": 1,
                                                                 "basis": {"input_fact_ids": [1], "scope": "inside"}})
    res = t2p.run(_Conn(), "SYN")  # must not raise TypeError on None
    by = {}
    for rule, state, msg, comp in rec:
        by.setdefault(rule, []).append((state, msg, comp))
    # unusable inputs -> Couldn't confirm (Inconclusive) with a reason
    t04 = [x for x in by["T2P-04"] if "MCV" in x[1]][0]
    assert t04[0] == "Inconclusive" and "no usable number" in t04[1] and "'5-6%'" in t04[1]
    assert by["T2P-05"][0][0] == "Inconclusive" and by["T2P-05"][0][2]["reason"] == "no usable number"
    assert [s for s, _, _ in by["T2P-06"]] == ["Inconclusive"] and "2028" in by["T2P-06"][0][1]
    t10 = {m.split(" ")[0]: s for s, m, _ in by["T2P-10"]}
    assert t10["pavement.growth.MCV:"] == "Inconclusive" and t10["pavement.growth.LCV"] == "Passed"
    # usable checks still ran
    assert by["T2P-01"][0][0] == "Passed"
    assert by["T2P-09"][0][0] == "Passed" and by["T2P-11"][0][0] == "Review required"
    assert len(res) == len(rec)


def test_r7_blank_t2p12_input_and_blank_design_period(monkeypatch):
    global FACTS
    saved = FACTS
    FACTS = [fact("traffic.A", "1000"), fact("traffic.P", "900"), fact("traffic.r", " "), fact("traffic.x", "2"),
             fact("traffic.design_period", ""), fact("project.road_category", "NH")]
    try:
        rec = []
        monkeypatch.setattr(t2p, "_facts", _fake_facts)
        monkeypatch.setattr(t2p, "record", lambda conn, pid, rule, state, msg, ids, **kw: rec.append((rule, state, msg)) or {"state": state})
        t2p._clause_checks(_Conn(), "SYN", 1)
        st = {r: s for r, s, _ in rec}
        assert st["T2P-12"] == "Inconclusive" and st["T2P-11"] == "Inconclusive"
    finally:
        FACTS = saved
