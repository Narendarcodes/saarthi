"""Validation run + finding writer that satisfies the lineage contract (ARCHITECTURE §12a).

Clause-derived rules that are still pending expert verification never produce Passed/Failed:
their computed outcome is kept in ``computed`` and the finding state is "Review required".
"""
from __future__ import annotations

import json

from .db import lineage_event

SEVERITY = {"Failed": "error", "Review required": "warning", "Inconclusive": "warning", "Not evaluated": "info",
            "Not applicable": "info", "Passed": "info"}


def record(conn, project_id, rule_id, state, message, fact_ids, *, computed=None, applicability_id=None, version="1",
           module_version="modules/1", clause_link=True, retrieval_run_id=None):
    rule = conn.execute("SELECT * FROM validation.rules WHERE id=%s AND version=%s", (rule_id, version)).fetchone()
    if rule is None:
        raise KeyError(f"rule {rule_id}@{version} not loaded")
    computed = dict(computed or {})
    if not rule["internal_consistency"] and rule["approval_status"] != "expert_confirmed" and state in ("Passed", "Failed"):
        computed["deterministic_outcome"] = state
        state = "Review required"
        message += " [rule pending expert verification]"
    if not fact_ids:
        state, message = "Not evaluated", message + " (no input facts)"
    run = conn.execute(
        "INSERT INTO validation.validation_runs (project_id, module, module_version, rule_id, rule_version, applicability_id, input_fact_ids, computed, result_state) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (project_id, rule["module"], module_version, rule_id, version, applicability_id, list(fact_ids), json.dumps(computed, default=str), state)).fetchone()
    if not fact_ids:
        lineage_event(conn, project_id, "validation_run", "validation_run", run["id"], [], {"rule": rule_id, "state": state})
        return {"run_id": run["id"], "finding_id": None, "state": state}
    f = conn.execute("INSERT INTO validation.findings (validation_run_id, severity, state, message) VALUES (%s,%s,%s,%s) RETURNING id",
                     (run["id"], SEVERITY[state], state, message)).fetchone()
    for i, fid in enumerate(fact_ids):
        conn.execute("INSERT INTO validation.evidence_links (finding_id, fact_id, role) VALUES (%s,%s,%s)", (f["id"], fid, "lhs" if i == 0 else "input"))
    if rule["clause_id"] and clause_link:
        conn.execute("INSERT INTO validation.evidence_links (finding_id, clause_id, role) VALUES (%s,%s,'clause')", (f["id"], rule["clause_id"]))
    if retrieval_run_id:
        conn.execute("INSERT INTO validation.evidence_links (finding_id, chunk_id, role, retrieval_run_id) "
                     "SELECT %s, (r->>'chunk_id')::uuid, 'retrieval', id FROM validation.retrieval_runs, jsonb_array_elements(results) r WHERE id=%s LIMIT 3",
                     (f["id"], retrieval_run_id))
    lineage_event(conn, project_id, "finding", "finding", f["id"], [str(x) for x in fact_ids] + [str(run["id"])], {"rule": rule_id, "state": state})
    return {"run_id": run["id"], "finding_id": f["id"], "state": state}


def lineage(conn, finding_id) -> list[dict]:
    return conn.execute("SELECT * FROM validation.finding_lineage WHERE finding_id=%s", (finding_id,)).fetchall()


def lineage_violations(conn, project_id) -> list[dict]:
    return conn.execute(
        "SELECT f.id, validation.check_finding_lineage(f.id) AS problem FROM validation.findings f JOIN validation.validation_runs v ON v.id=f.validation_run_id "
        "WHERE v.project_id=%s AND v.superseded_at IS NULL AND validation.check_finding_lineage(f.id) IS NOT NULL", (project_id,)).fetchall()
