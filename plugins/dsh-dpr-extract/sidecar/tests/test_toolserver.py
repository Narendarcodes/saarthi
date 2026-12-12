"""Spec 08 T8.3: tool server protocol (no DB needed)."""
import io
import json

from hyperion_extract import toolserver


class FakeConn:
    def __init__(self):
        self.closed = False

    def rollback(self):
        pass

    def close(self):
        self.closed = True


def test_round_trip_and_errors(monkeypatch):
    conns = []
    monkeypatch.setattr(toolserver.db, "connect", lambda: conns.append(FakeConn()) or conns[-1])

    def fake_run(conn, name, args):
        if name == "boom":
            raise OSError("server closed the connection")
        if name == "bad":
            raise toolserver.ToolError("unknown tool")
        return {"echo": args}

    monkeypatch.setattr(toolserver, "run_tool", fake_run)
    state = {}
    assert toolserver.handle('{"id": 1, "name": "dpr_x", "args": {"a": 1}}', state) == {"id": 1, "ok": True, "tool": "dpr_x", "result": {"echo": {"a": 1}}}
    assert toolserver.handle('{"id": 2, "name": "dpr_y"}', state)["ok"] is True
    assert len(conns) == 1  # one connection reused
    r = toolserver.handle('{"id": 3, "name": "bad"}', state)
    assert r["ok"] is False and r["id"] == 3 and "unknown tool" in r["error"]
    r = toolserver.handle('{"id": 4, "name": "boom"}', state)
    assert r["ok"] is False and r["error"] == "sidecar database error" and conns[0].closed
    assert toolserver.handle('{"id": 5, "name": "dpr_z"}', state)["ok"] is True
    assert len(conns) == 2  # reconnected after the failure
    assert toolserver.handle("not json", state)["ok"] is False
    assert toolserver.handle('{"id": 6, "name": 3}', state)["ok"] is False


def test_main_announces_ready_and_answers_each_line(monkeypatch):
    monkeypatch.setattr("hyperion_extract.cli.ensure_local_dsn", lambda: None)
    monkeypatch.setattr(toolserver.db, "connect", FakeConn)
    monkeypatch.setattr(toolserver, "run_tool", lambda c, n, a: n)
    out = io.StringIO()
    toolserver.main(io.StringIO('{"id": 7, "name": "dpr_a"}\n\n{"id": 8, "name": "dpr_b"}\n'), out)
    lines = [json.loads(x) for x in out.getvalue().splitlines()]
    assert lines[0]["ready"] is True
    assert [(x["id"], x["result"]) for x in lines[1:]] == [(7, "dpr_a"), (8, "dpr_b")]


def test_export_workbench_goes_through_the_held_connection(monkeypatch):
    monkeypatch.setattr(toolserver.db, "connect", FakeConn)
    monkeypatch.setattr(toolserver, "export_workbench", lambda conn, project: {"project": project, "conn": type(conn).__name__})
    r = toolserver.handle('{"id": 9, "name": "__export_workbench", "args": {"project": "NH753B"}}', {})
    assert r == {"id": 9, "ok": True, "tool": "__export_workbench", "result": {"project": "NH753B", "conn": "FakeConn"}}


class _Conn:
    closed = False
    def __init__(self): self.rolled = 0
    def rollback(self): self.rolled += 1
    def close(self): self.closed = True


def test_snapshot_export_ends_its_transaction(monkeypatch):
    conn = _Conn()
    monkeypatch.setattr(toolserver, "export_workbench", lambda c, p: {"project": p})
    out = toolserver.handle(json.dumps({"id": 7, "name": "__export_workbench", "args": {"project": "P"}}), {"conn": conn})
    assert out["ok"] and conn.rolled == 1


def test_driver_errors_are_not_sent_to_the_caller(monkeypatch):
    class Boom(Exception): pass
    def bad(c, n, a): raise Boom("password authentication failed for user x")
    monkeypatch.setattr(toolserver, "run_tool", bad)
    out = toolserver.handle(json.dumps({"id": 8, "name": "dpr_catalog", "args": {}}), {"conn": _Conn()})
    assert out == {"id": 8, "ok": False, "tool": "dpr_catalog", "error": "sidecar database error"}
