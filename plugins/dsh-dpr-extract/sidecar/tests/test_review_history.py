"""dpr_review_history: read-only view of the append-only decision log (synthetic rows, no Postgres)."""
import pytest

from hyperion_extract import tools as T


class FakeConn:
    def __init__(self, rows):
        self.rows, self.calls, self.commits, self.rollbacks = rows, [], 0, 0

    def execute(self, sql, params=()):
        self.calls.append((sql, list(params)))
        return self

    def fetchall(self):
        return self.rows

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


ROWS = [{"id": "d1", "finding_id": "f-1", "action": "accept", "corrected_value": {"decision": "accept_observation"},
         "reviewer": "officer", "reason": None, "created_at": "2026-12-06T01:00:00+05:30"}]


def test_history_by_finding_is_read_only():
    c = FakeConn(ROWS)
    out = T.run_tool(c, "dpr_review_history", {"finding_id": "f-1"})
    assert out == {"count": 1, "decisions": ROWS}
    sql, params = c.calls[0]
    assert "FROM validation.review_decisions" in sql and "target_type='finding'" in sql
    assert params == ["f-1"] and "ORDER BY d.created_at" in sql
    assert c.commits == 0 and c.rollbacks == 1  # not in WRITES: never commits
    assert "dpr_review_history" not in T.WRITES


def test_history_by_project_filters_through_validation_runs():
    c = FakeConn([])
    out = T.run_tool(c, "dpr_review_history", {"project": "SYN1"})
    assert out["count"] == 0
    sql, params = c.calls[0]
    assert "v.project_id=%s" in sql and params == ["SYN1"]


def test_history_needs_a_target():
    with pytest.raises(T.ToolError):
        T.run_tool(FakeConn([]), "dpr_review_history", {})
