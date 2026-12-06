"""A0: Postgres connection and migrations. Local only: the DSN comes from HYPERION_DSN."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

MIGRATIONS = Path(__file__).resolve().parents[2] / "schemas" / "migrations"


def connect(dsn: str | None = None) -> psycopg.Connection:
    dsn = dsn or os.environ.get("HYPERION_DSN")
    if not dsn:
        raise RuntimeError("HYPERION_DSN is not set (local Postgres DSN)")
    return psycopg.connect(dsn, row_factory=dict_row)


def migrate(conn: psycopg.Connection) -> list[str]:
    """Apply migrations in order, once each. Returns the names applied now."""
    conn.execute("CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, sha256 char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())")
    done = {r["name"]: r["sha256"] for r in conn.execute("SELECT name, sha256 FROM public.schema_migrations")}
    applied = []
    for f in sorted(MIGRATIONS.glob("*.sql")):
        sql = f.read_text(encoding="utf-8")
        h = hashlib.sha256(sql.encode()).hexdigest()
        if f.name in done:
            if done[f.name] != h:
                raise RuntimeError(f"migration {f.name} changed after it was applied; add a new migration instead")
            continue
        with conn.transaction():
            conn.execute(sql)
            conn.execute("INSERT INTO public.schema_migrations (name, sha256) VALUES (%s, %s)", (f.name, h))
        applied.append(f.name)
    conn.commit()
    return applied


def lineage_event(conn, project_id, event_type, subject_type, subject_id, parent_ids=(), payload=None):
    conn.execute(
        "INSERT INTO validation.lineage_events (project_id, event_type, subject_type, subject_id, parent_ids, payload) VALUES (%s,%s,%s,%s,%s,%s)",
        (project_id, event_type, subject_type, str(subject_id), [str(p) for p in parent_ids], json.dumps(payload or {})))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()
