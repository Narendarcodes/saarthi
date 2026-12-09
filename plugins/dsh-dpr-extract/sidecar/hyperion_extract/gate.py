"""A9: release gate (EVALS rev 5 §6). Read-only SQL over one project; writes metrics.json + report.md.

Blocking checks computable from the database are computed here. Checks that need gold data
(seeded fixtures 100%/0 FP, 6/6 known issues) are covered by the pytest end-to-end suite on
synthetic fixtures and are reported with that label, never claimed from this script.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
from pathlib import Path

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
# Never in git: source PDFs, NHAI sample data, standards texts (all rights reserved).
LEAK_PATTERNS = [re.compile(p, re.I) for p in (r"\.pdf$", r"irc[._-]?gov[._-]?in", r"nh[-_ ]?753b", r"sagbara", r"netrang")]
LEAK_ALLOW = re.compile(r"(^|/)(docs|reports)/[^/]*\.md$")


def _one(conn, sql, params=()):
    return conn.execute(sql, params).fetchone()


def lineage_check(conn, project):
    rows = conn.execute(
        "SELECT f.id, validation.check_finding_lineage(f.id) AS problem, ru.internal_consistency, "
        "  bool_and(l.filename IS NOT NULL AND l.revision_sha256 IS NOT NULL AND l.pdf_page_index IS NOT NULL AND l.raw_value IS NOT NULL) AS facts_ok, "
        "  bool_or(l.clause_no IS NOT NULL) AS has_clause, count(l.*) AS n_links "
        "FROM validation.findings f JOIN validation.validation_runs v ON v.id=f.validation_run_id "
        "JOIN validation.rules ru ON (ru.id, ru.version)=(v.rule_id, v.rule_version) "
        "LEFT JOIN validation.finding_lineage l ON l.finding_id=f.id WHERE v.project_id=%s AND v.superseded_at IS NULL GROUP BY f.id, ru.internal_consistency",
        (project,)).fetchall()
    bad = [str(r["id"]) for r in rows if r["problem"] or not r["n_links"] or not r["facts_ok"]
           or not (r["internal_consistency"] or r["has_clause"])]
    return {"findings": len(rows), "complete": len(rows) - len(bad), "bad_ids": bad[:20],
            "pct": 100.0 if not rows else round(100 * (len(rows) - len(bad)) / len(rows), 2)}


def run_gate(conn, project: str, repo_root: Path | None = None, commit: str | None = None) -> dict:
    lin = lineage_check(conn, project)
    unsafe_outcomes = _one(conn,
        "SELECT count(*) n FROM validation.validation_runs v JOIN validation.rules ru ON (ru.id, ru.version)=(v.rule_id, v.rule_version) "
        "WHERE v.project_id=%s AND v.superseded_at IS NULL AND NOT ru.internal_consistency AND ru.approval_status <> 'expert_confirmed' AND v.result_state IN ('Passed','Failed')",
        (project,))["n"]
    unsafe_matched = _one(conn,
        "SELECT count(*) n FROM validation.project_applicability pa JOIN validation.rules ru ON (ru.id, ru.version)=(pa.rule_id, pa.rule_version) "
        "WHERE pa.project_id=%s AND pa.outcome='MATCHED' AND ru.approval_status <> 'expert_confirmed'", (project,))["n"]
    edition_mix = _one(conn,
        "SELECT count(*) n FROM validation.retrieval_runs rr, jsonb_array_elements(rr.results) r "
        "JOIN standards.chunks ch ON ch.id=(r->>'chunk_id')::uuid JOIN standards.editions e ON e.id=ch.edition_id "
        "WHERE rr.corpus='standards' AND e.edition <> rr.filters->>'edition'")["n"]
    scope_leak = _one(conn,
        "SELECT count(*) n FROM validation.retrieval_runs rr, jsonb_array_elements(rr.results) r "
        "JOIN core.evidence_chunks ch ON ch.id=(r->>'chunk_id')::uuid WHERE rr.corpus='evidence' AND ch.project_id <> rr.filters->>'project_id'")["n"]
    bad_citations = _one(conn,
        "SELECT count(*) n FROM validation.evidence_links l LEFT JOIN standards.clauses c ON c.id=l.clause_id "
        "JOIN validation.findings f ON f.id=l.finding_id JOIN validation.validation_runs v ON v.id=f.validation_run_id "
        "WHERE v.project_id=%s AND l.role='clause' AND c.id IS NULL", (project,))["n"]
    hallucinated = _one(conn,
        "SELECT count(*) n FROM validation.rules ru WHERE ru.card ? 'clause_no' AND ru.clause_id IS NULL")["n"]
    runs = conn.execute(
        "SELECT er.engine, er.mode, count(*) n, bool_and(er.vram_check='released') released FROM core.extraction_runs er "
        "JOIN core.document_revisions dr ON dr.id=er.revision_id JOIN core.source_documents sd ON sd.id=dr.source_document_id "
        "WHERE sd.project_id=%s AND er.vram_check IS DISTINCT FROM 'remote_host' GROUP BY 1,2", (project,)).fetchall()
    live = [r for r in runs if r["mode"] == "live"]
    inputs = conn.execute(
        "SELECT sd.filename, dr.revision_label, dr.sha256 FROM core.document_revisions dr JOIN core.source_documents sd ON sd.id=dr.source_document_id "
        "WHERE sd.project_id=%s ORDER BY 1", (project,)).fetchall()
    leaks = data_leak_scan(repo_root) if repo_root else None
    blocking = {
        "lineage_contract_100pct": lin["pct"] == 100.0 and lin["findings"] > 0,
        "auto_accepted_unverified_outcomes_0": unsafe_outcomes == 0,
        "applicability_safety_0": unsafe_matched == 0,
        "edition_separation_0": edition_mix == 0,
        "scope_leakage_0": scope_leak == 0,
        "citation_validity_100pct": bad_citations == 0,
        "hallucinated_clauses_0": hallucinated == 0,
        "vram_release": (not live) or all(r["released"] for r in live),
    }
    if leaks is not None:
        blocking["no_nhai_or_standards_data_in_git"] = not leaks
    return {
        "gate": "EVALS rev 5 §6", "project": project, "passed": all(blocking.values()), "blocking": blocking,
        "measures": {"lineage": lin, "unsafe_outcomes": unsafe_outcomes, "unsafe_matched": unsafe_matched, "edition_mix": edition_mix,
                     "scope_leak": scope_leak, "bad_citations": bad_citations, "hallucinated_clauses": hallucinated, "data_leaks": leaks},
        "not_computed_here": {"seeded_fixtures_100pct_0fp": "pytest tests/test_db_e2e.py (synthetic fixtures)",
                              "known_issues_6_of_6": "pytest tests/test_db_e2e.py (synthetic fixtures)"},
        "hardware": "no live GPU run claimed" if not live else f"{len(live)} live engine groups",
        "provenance": {"commit": commit or os.environ.get("GITHUB_SHA") or _git_head(repo_root), "date_ist": dt.datetime.now(IST).isoformat(timespec="seconds"),
                       "inputs": [dict(r) for r in inputs], "engines": [dict(r) for r in runs], "label": "candidate gold / synthetic; not expert-verified"},
    }


def _git_head(root):
    try:
        return subprocess.run(["git", "-C", str(root or "."), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return None


def data_leak_scan(root: Path) -> list[str]:
    """Paths in git (or the tree, if not a git checkout) that look like source PDFs or NHAI/standards data."""
    try:
        files = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, check=True).stdout.splitlines()
    except Exception:
        files = [str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() and "node_modules" not in p.parts and ".git" not in p.parts]
    return [f for f in files if any(p.search(f) for p in LEAK_PATTERNS) and not LEAK_ALLOW.search(f)]


def report_md(res: dict) -> str:
    lines = [f"# Release gate: {'PASS' if res['passed'] else 'FAIL'} ({res['project']})", "",
             f"Commit `{res['provenance']['commit']}` · {res['provenance']['date_ist']} IST · {res['provenance']['label']}", "",
             "| Blocking check | Result |", "|---|---|"]
    lines += [f"| {k} | {'pass' if v else '**FAIL**'} |" for k, v in res["blocking"].items()]
    lines += ["", f"Lineage: {res['measures']['lineage']['complete']}/{res['measures']['lineage']['findings']} findings complete.",
              f"Hardware: {res['hardware']}.", "", "Not computed by this script: " +
              "; ".join(f"{k} -> {v}" for k, v in res["not_computed_here"].items())]
    return "\n".join(lines) + "\n"
