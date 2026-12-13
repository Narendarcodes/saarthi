"""Dynamic requirements: drafts are verified, arithmetic decides, the model never does (no DB, no LLM)."""
import pytest

from hyperion_extract import dynreq as D

CL = ("Traffic growth rates shall be established for each category of commercial vehicles. In the absence of data for "
      "estimation of the annual growth rate of commercial vehicles or when the estimated growth rate is less than 5 per cent, "
      "a minimum annual growth rate of 5 per cent should be used for commercial vehicles for estimating the design traffic.")
LIMIT = {"req_id": "x/4.2.2/b", "clause_no": "4.2.2", "kind": "limit", "strength": "should", "parameter": "pavement.growth.*",
         "op": ">=", "value": 5, "verbatim": "a minimum annual growth rate of 5 per cent should be used for commercial vehicles"}


def test_verbatim_must_be_in_clause():
    assert D.validate_spec(LIMIT, CL) == []
    assert "verbatim sentence not found in the clause text" in D.validate_spec({**LIMIT, "verbatim": "a minimum of 4 per cent"}, CL)


@pytest.mark.parametrize("expr", ["__import__('os').system('id')", "x.__class__", "open('f')", "[a for a in b]"])
def test_expressions_are_arithmetic_only(expr):
    assert any("unsafe" in p for p in D.validate_spec({**LIMIT, "applies_if": expr}, CL))


def test_limit_per_category_and_strength():
    f = {"pavement.growth.bus": {"value": 5.0, "page": 19}, "pavement.growth.lcv": {"value": 4.0, "page": 19}}
    r = D.evaluate(LIMIT, f, {})
    assert r["state"] == "Deviation" and [c["ok"] for c in r["checks"]] == [True, False]  # should -> deviation, not fail
    assert D.evaluate({**LIMIT, "strength": "shall"}, f, {})["state"] == "Failed"
    assert D.evaluate(LIMIT, {}, {})["state"] == "Needs value"


def test_lookup_applicability_and_conditional():
    lk = {"req_id": "l", "clause_no": "4.5.1.5", "kind": "lookup", "strength": "should", "parameter": "pavement.ldf",
          "select_by": "carriageway", "table": {"dual_two_lane": 0.75}}
    f = {"pavement.ldf": {"value": 0.75}}
    assert D.evaluate(lk, f, {"carriageway": "dual_two_lane"})["state"] == "Passed"
    assert D.evaluate(lk, f, {"carriageway": "two_lane_two_way"})["state"] == "Not applicable"
    assert D.evaluate(lk, f, {})["state"] == "Needs value"
    gate = {"req_id": "g", "clause_no": "4.3.1", "kind": "limit", "strength": "shall", "applies_if": "design_msa > 300",
            "parameter": "pavement.design_period", "op": ">=", "value": 30}
    assert D.evaluate(gate, {"pavement.design_period": {"value": 20}}, {"design_msa": 75})["state"] == "Not applicable"
    assert D.evaluate(gate, {"pavement.design_period": {"value": 20}}, {"design_msa": 400})["state"] == "Failed"
    cond = {"req_id": "c", "clause_no": "4.3.1", "kind": "conditional", "strength": "recommended", "parameter": "pavement.design_period",
            "branches": [{"when": "road_category in ('NH','SH','Urban')", "op": ">=", "value": 20}, {"when": "road_category not in ('NH','SH','Urban')", "op": ">=", "value": 15}]}
    assert D.evaluate(cond, {"pavement.design_period": {"value": 15}}, {"road_category": "MDR"})["state"] == "Passed"
    assert D.evaluate(cond, {"pavement.design_period": {"value": 15}}, {"road_category": "NH"})["state"] == "Deviation"


def test_formula_row_recompute():
    fm = {"req_id": "f", "clause_no": "4.6.1", "kind": "formula", "strength": "should", "formula": "A * F * D * S * 365 / 1000000",
          "inputs": {"A": "cv", "F": "vdf", "D": "ldf", "S": "dir"}, "target": "msa", "tolerance_rel": 0.01}
    f = {"cv": {"value": 1380}, "vdf": {"value": 3.84}, "ldf": {"value": 0.75}, "dir": {"value": 0.5}, "msa": {"value": 0.73}}
    r = D.evaluate(fm, f, {})
    assert r["state"] == "Passed" and abs(r["checks"][0]["irc"] - 0.7253) < 1e-3
    assert D.evaluate(fm, {**f, "msa": {"value": 0.80}}, {})["state"] == "Deviation"
    assert "formula needs formula and target" in " ".join(D.validate_spec({**fm, "formula": None, "verbatim": ""}, ""))


def test_r5_remote_llm_needs_admin_setting_and_env(tmp_path, monkeypatch):
    """R5 (owner 13 Dec 2026): IRC drafting reaches a remote model only with BOTH llm.allowRemote (Admin) and
    SAARTHI_ALLOW_REMOTE_LLM=1, like the workbench. No network: the blocked cases raise before any request."""
    import json
    settings = tmp_path / "settings.json"
    monkeypatch.setenv("HYPERION_SETTINGS_FILE", str(settings))
    monkeypatch.setenv("HYPERION_LLM_BASE_URL", "https://api.example.invalid/v1")
    monkeypatch.setenv("HYPERION_LLM_MODEL", "m")
    calls = []
    monkeypatch.setattr(D.urllib.request, "urlopen", lambda *a, **k: calls.append(a) or (_ for _ in ()).throw(OSError("net")))
    for admin, env in ((False, "1"), (True, None), (False, None)):
        settings.write_text(json.dumps({"llm": {"revision": 1, "user": {"allowRemote": admin}}}))
        if env:
            monkeypatch.setenv("SAARTHI_ALLOW_REMOTE_LLM", env)
        else:
            monkeypatch.delenv("SAARTHI_ALLOW_REMOTE_LLM", raising=False)
        assert D.remote_allowed() is False
        with pytest.raises(RuntimeError, match="REMOTE_LLM_BLOCKED"):
            D._llm([{"role": "user", "content": "x"}])
    settings.unlink()
    monkeypatch.setenv("SAARTHI_ALLOW_REMOTE_LLM", "1")
    assert D.remote_allowed() is False  # no settings file = Admin half off
    settings.write_text(json.dumps({"llm": {"revision": 2, "user": {"allowRemote": True}}}))
    assert D.remote_allowed() is True
    with pytest.raises(OSError):  # both halves on: the request is attempted
        D._llm([{"role": "user", "content": "x"}])
    assert len(calls) == 1
    monkeypatch.setenv("HYPERION_LLM_BASE_URL", "http://127.0.0.1:8080/v1")
    settings.unlink()
    monkeypatch.delenv("SAARTHI_ALLOW_REMOTE_LLM")
    with pytest.raises(OSError):  # a local model needs neither half
        D._llm([{"role": "user", "content": "x"}])
