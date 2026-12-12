"""Spec 08 T8.4: background jobs (core.jobs) and their runner.

The API creates a row (``create``) and starts ``python -m hyperion_extract.jobs <id>`` as its own process, so a job
outlives the request and a page reload. The runner reports progress on a separate autocommit connection and does the
work on another, committing once per document: a cancel (flag polled between documents, or SIGTERM mid-document)
rolls back the document in flight, so no half-registered revision is left behind.
"""
from __future__ import annotations

import re
import signal
import sys

from psycopg.errors import UniqueViolation
from psycopg.types.json import Json

from . import db, project_setup

STALE = "10 minutes"  # a queued/running job with no heartbeat for this long is treated as abandoned
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
COLS = "id, project_id, kind, state, progress, message, result, cancel_requested, created_by, created_at, started_at, finished_at"


class JobError(Exception):
    pass


class JobCancelled(BaseException):  # not Exception: per-file "except Exception" in import_folder must not swallow it
    pass


def _validate_setup_import(conn, project, args):
    return {"folder": str(project_setup._safe_folder(args.get("folder")))}


KINDS = {"setup_import": (_validate_setup_import,
                          lambda conn, project, args, progress: project_setup.import_folder(conn, {**args, "project": project}, progress=progress))}


def create(conn, args: dict) -> dict:
    project, kind = str(args.get("project") or ""), str(args.get("kind") or "")
    if kind not in KINDS:
        raise JobError(f"unknown job kind {kind!r}")
    if not conn.execute("SELECT 1 FROM core.projects WHERE id=%s", (project,)).fetchone():
        raise JobError("unknown project")
    try:
        job_args = KINDS[kind][0](conn, project, args.get("args") or {})
    except project_setup.SetupError as e:
        raise JobError(str(e))
    conn.execute("UPDATE core.jobs SET state='failed', message='abandoned (runner stopped)', finished_at=now() "
                 f"WHERE project_id=%s AND kind=%s AND state IN ('queued','running') AND heartbeat_at < now() - interval '{STALE}'",
                 (project, kind))
    try:
        with conn.transaction():
            row = conn.execute(f"INSERT INTO core.jobs (project_id, kind, args, created_by) VALUES (%s,%s,%s,%s) RETURNING {COLS}",
                               (project, kind, Json(job_args), str(args.get("created_by") or "")[:120] or None)).fetchone()
    except UniqueViolation:
        raise JobError(f"a {kind} job is already running for this project")
    return {"job": row}


def _row(conn, args: dict, sql: str) -> dict:
    project, jid = str(args.get("project") or ""), str(args.get("id") or "")
    if not _UUID.match(jid):
        raise JobError("unknown job")
    row = conn.execute(sql, (jid, project)).fetchone()
    if not row:
        raise JobError("unknown job")
    return {"job": row}


def get(conn, args: dict) -> dict:
    return _row(conn, args, f"SELECT {COLS} FROM core.jobs WHERE id=%s AND project_id=%s")


def request_cancel(conn, args: dict) -> dict:
    return _row(conn, args, "UPDATE core.jobs SET cancel_requested = true, state = CASE WHEN state='queued' THEN 'cancelled' ELSE state END, "
                f"finished_at = CASE WHEN state='queued' THEN now() ELSE finished_at END WHERE id=%s AND project_id=%s RETURNING {COLS}")


def _finish(st, jid, state, message, result=None):
    st.execute("UPDATE core.jobs SET state=%s, message=%s, result=%s, finished_at=now(), "
               "progress=CASE WHEN %s::text='done' THEN 100 ELSE progress END WHERE id=%s",
               (state, message[:300], Json(result) if result is not None else None, state, jid))


def run(jid: str, dsn: str | None = None) -> int:
    st = db.connect(dsn)
    st.autocommit = True
    job = st.execute("UPDATE core.jobs SET state='running', started_at=now(), heartbeat_at=now(), message='started' "
                     "WHERE id=%s AND state='queued' RETURNING id, project_id, kind, args", (jid,)).fetchone()
    if not job:
        st.close()
        return 1

    def on_term(*_):
        raise JobCancelled()

    def progress(i: int, n: int, label: str):
        if st.execute("SELECT cancel_requested FROM core.jobs WHERE id=%s", (jid,)).fetchone()["cancel_requested"]:
            raise JobCancelled()
        st.execute("UPDATE core.jobs SET progress=%s, message=%s, heartbeat_at=now() WHERE id=%s",
                   (min(99, int(100 * i / max(n, 1))), f"{i} of {n}: {label}"[:200], jid))

    conn = db.connect(dsn)
    signal.signal(signal.SIGTERM, on_term)
    try:
        result = KINDS[job["kind"]][1](conn, job["project_id"], job["args"], progress)
        conn.commit()
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        _finish(st, jid, "done", "done", result)
    except JobCancelled:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        conn.rollback()
        _finish(st, jid, "cancelled", "cancelled")
    except Exception as e:  # noqa: BLE001 - every failure is recorded on the job
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        conn.rollback()
        _finish(st, jid, "failed", f"{type(e).__name__}: {e}")
    finally:
        conn.close()
        st.close()
    return 0


if __name__ == "__main__":
    from .cli import ensure_local_dsn
    ensure_local_dsn()
    raise SystemExit(run(sys.argv[1]))
