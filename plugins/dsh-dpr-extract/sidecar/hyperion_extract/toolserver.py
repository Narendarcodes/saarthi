"""Spec 08 T8.3: long-lived tool server for the workbench API.

Reads one JSON request per line on stdin ``{"id": 1, "name": "dpr_catalog", "args": {...}}`` and answers one line
on stdout ``{"id": 1, "ok": true, "tool": ..., "result": ...}`` (same envelope as ``cli tool``). Holds one Postgres
connection for its lifetime and reconnects after a connection error, so a read no longer pays for a new Python
process and a new connection. Named toolserver (not worker) because ``worker.py`` is the model lifecycle (A4g).
"""
from __future__ import annotations

import json
import sys

from . import db
from .tools import ToolError, export_workbench, run_tool


def handle(line: str, state: dict) -> dict:
    try:
        req = json.loads(line)
    except json.JSONDecodeError as e:
        return {"id": None, "ok": False, "error": f"bad json: {e}"}
    rid, name, args = req.get("id"), req.get("name"), req.get("args") or {}
    if not isinstance(name, str) or not isinstance(args, dict):
        return {"id": rid, "ok": False, "tool": name, "error": "name must be a string and args an object"}
    try:
        if state.get("conn") is None or state["conn"].closed:
            state["conn"] = db.connect()
        if name == "__export_workbench":  # internal: the /snapshot export, not reachable from Ask (ASK_TOOLS)
            try:
                return {"id": rid, "ok": True, "tool": name, "result": export_workbench(state["conn"], str(args["project"]))}
            finally:  # end the read transaction so no lock is held while idle (migrations, vacuum)
                state["conn"].rollback()
        return {"id": rid, "ok": True, "tool": name, "result": run_tool(state["conn"], name, args)}
    except (ToolError, KeyError, RuntimeError, ValueError) as e:
        return {"id": rid, "ok": False, "tool": name, "error": str(e)}
    except Exception as e:  # connection or driver failure: drop the connection, answer, keep serving
        try:
            if state.get("conn") is not None:
                state["conn"].close()
        except Exception:
            pass
        state["conn"] = None
        print(f"toolserver: {name}: {type(e).__name__}: {e}", file=sys.stderr, flush=True)  # full detail stays in the log
        return {"id": rid, "ok": False, "tool": name, "error": "sidecar database error"}


def main(stdin=sys.stdin, stdout=sys.stdout) -> int:
    from .cli import ensure_local_dsn
    ensure_local_dsn()
    state: dict = {}
    print(json.dumps({"id": 0, "ok": True, "ready": True}), file=stdout, flush=True)
    for line in stdin:
        if line.strip():
            print(json.dumps(handle(line, state), default=str), file=stdout, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
