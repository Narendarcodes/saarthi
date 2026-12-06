"""A11: applicability resolver. Never assumes a standard applies.

IRC:37-2018 cl. 2.1 scope (read from the stored clause): new flexible pavements and reconstruction
of damaged pavements, design traffic >= 2 msa. < 2 msa -> IRC:SP:72; rehabilitation (overlay) ->
IRC:115 / IRC:81. Outcomes:
* NOT_EVALUATED - a scope input is unknown (no active fact for it).
* NEEDS_REVIEW  - inputs known; the result (inside or outside scope) still needs an engineer,
                  because the rule card is pending expert verification.
* MATCHED       - inputs known, inside scope, and the scope card is expert_confirmed.
"""
from __future__ import annotations

import json

SCOPE_RULE = ("T2P-08", "1")


def _fact(conn, project_id, code):
    return conn.execute("SELECT id, raw_value, normalized_value, pdf_page_index FROM core.fact_current WHERE project_id=%s AND parameter_code=%s "
                        "ORDER BY created_at DESC LIMIT 1", (project_id, code)).fetchone()


def resolve_irc37(conn, project_id: str) -> dict:
    rule = conn.execute("SELECT * FROM validation.rules WHERE id=%s AND version=%s", SCOPE_RULE).fetchone()
    if rule is None:
        raise RuntimeError("scope rule card not loaded")
    clause = conn.execute("SELECT id, edition_id FROM standards.clauses WHERE id=%s", (rule["clause_id"],)).fetchone()
    inputs = {c: _fact(conn, project_id, c) for c in ("project.pavement_type", "project.work_type", "pavement.design_msa")}
    missing = [k for k, v in inputs.items() if v is None]
    basis = {"clause": "IRC:37-2018 cl. 2.1", "inputs": {k: (v["raw_value"] if v else None) for k, v in inputs.items()},
             "input_fact_ids": [str(v["id"]) for v in inputs.values() if v]}
    if missing:
        outcome, reason = "NOT_EVALUATED", f"scope inputs unknown: {', '.join(missing)}"
    else:
        ptype = inputs["project.pavement_type"]["raw_value"].strip().lower()
        work = inputs["project.work_type"]["raw_value"].strip().lower()
        msa = inputs["pavement.design_msa"]["normalized_value"]
        inside = ptype == "flexible" and work in ("new", "reconstruction") and msa is not None and float(msa) >= 2
        if not inside:
            why = []
            if ptype != "flexible":
                why.append(f"pavement type {ptype!r} (IRC:37 covers flexible pavements)")
            if work not in ("new", "reconstruction"):
                why.append(f"work type {work!r} (rehabilitation overlays: IRC:115 / IRC:81)")
            if msa is not None and float(msa) < 2:
                why.append(f"design traffic {msa} msa < 2 (IRC:SP:72)")
            basis["scope"], reason = "outside", "; ".join(why)
            outcome = "NEEDS_REVIEW"
        else:
            basis["scope"] = "inside"
            confirmed = rule["approval_status"] == "expert_confirmed"
            outcome = "MATCHED" if confirmed else "NEEDS_REVIEW"
            reason = "inside cl. 2.1 scope" + ("" if confirmed else "; scope rule pending expert verification")
    row = conn.execute(
        "INSERT INTO validation.project_applicability (project_id, parameter_code, rule_id, rule_version, clause_id, edition_id, outcome, basis, reason) "
        "VALUES (%s,'pavement.design',%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (project_id, *SCOPE_RULE, clause["id"], clause["edition_id"], outcome, json.dumps(basis), reason)).fetchone()
    return {"applicability_id": row["id"], "outcome": outcome, "reason": reason, "basis": basis}
