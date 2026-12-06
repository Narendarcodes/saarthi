"""A1: canonical engineering facts. Maps reconcile.FactResult (+ the engine Candidate) to core.engineering_facts.

FactResult carries no page/bbox/unit; they come from the Candidate and the page context and are
lifted into columns here (A0-pre finding).
"""
from __future__ import annotations

import json

from .db import lineage_event
from .normalize import norm_number


def _num(v):
    try:
        n = norm_number(v) if v is not None else None
        return float(n) if n not in (None, "") else None
    except (TypeError, ValueError):
        return None


def upsert_fact(conn, project_id, revision_id, page_index, printed_label, cand, fr, artifact_id) -> str:
    conn.execute("UPDATE core.engineering_facts SET is_active=false WHERE revision_id=%s AND fact_key=%s AND is_active", (revision_id, cand.fact_key))
    row = conn.execute(
        "INSERT INTO core.engineering_facts (project_id, revision_id, fact_key, label, parameter_code, raw_value, raw_unit, normalized_value, unit, "
        "pdf_page_index, printed_page_label, bbox, artifact_id, engine, status, reason, corroborated, evidence) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (project_id, revision_id, cand.fact_key, cand.label, cand.parameter_code, fr.value if fr.value is not None else cand.raw_value,
         cand.raw_unit, _num(fr.value), cand.raw_unit, page_index, printed_label, cand.bbox, artifact_id, fr.engine, fr.status,
         fr.reason, fr.corroborated, json.dumps(fr.evidence, default=str))).fetchone()
    lineage_event(conn, project_id, "fact_reconciled", "fact", row["id"], [artifact_id], {"status": fr.status, "key": cand.fact_key})
    return row["id"]


def add_manual_fact(conn, project_id, revision_id, page_index, fact_key, label, parameter_code, value, unit=None, reviewer="engineer"):
    """A human-entered/corrected value (status human_corrected) with an append-only review record."""
    conn.execute("UPDATE core.engineering_facts SET is_active=false WHERE revision_id=%s AND fact_key=%s AND is_active", (revision_id, fact_key))
    row = conn.execute(
        "INSERT INTO core.engineering_facts (project_id, revision_id, fact_key, label, parameter_code, raw_value, raw_unit, normalized_value, unit, "
        "pdf_page_index, status, reason, engine) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'human_corrected','entered by reviewer','human') RETURNING id",
        (project_id, revision_id, fact_key, label, parameter_code, str(value), unit, _num(str(value)), unit, page_index)).fetchone()
    conn.execute("INSERT INTO validation.review_decisions (target_type, target_id, action, corrected_value, reviewer, reason) VALUES ('fact',%s,'modify',%s,%s,'manual entry')",
                 (str(row["id"]), json.dumps({"value": str(value)}), reviewer))
    return row["id"]


def active_facts(conn, project_id, parameter_prefix: str | None = None) -> list[dict]:
    q = "SELECT * FROM core.fact_current WHERE project_id=%s"
    args = [project_id]
    if parameter_prefix:
        q += " AND parameter_code LIKE %s"
        args.append(parameter_prefix + "%")
    return conn.execute(q + " ORDER BY parameter_code, pdf_page_index", args).fetchall()
