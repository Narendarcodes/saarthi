"""A8: the dpr_* tool layer (ARCHITECTURE rev 5 §9.4). One JSON object in, one JSON object out.

The DSH TypeScript plugin (``plugins/dsh-dpr-extract/plugin``) and the workbench export call these
through ``python -m hyperion_extract.cli tool <name> '<json>'``. Everything runs locally:
``ensure_local_dsn`` refuses a non-local Postgres unless HYPERION_ALLOW_REMOTE_DB=1 is set on
purpose, and no tool calls a remote API.

Deterministic Python stays authoritative: tools report rule outcomes, they never approve a rule.
"""
from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import urlparse

from psycopg.conninfo import conninfo_to_dict

from . import activity, applicability, boq, jobs, kb_import, project_setup, facts, findings, project_facts, rag, registry, rules, standards, t2p, tcs, xdoc
from .embed import get_embedder

LOCAL_HOSTS = {"", "localhost", "127.0.0.1", "::1"}
REVIEW_ACTIONS = {"accept": "accepted", "modify": "modified", "reject": "rejected"}


class ToolError(ValueError):
    """Bad tool input; the message is safe to show to the model and the officer."""


def ensure_local_dsn(dsn: str | None = None) -> None:
    dsn = dsn or os.environ.get("HYPERION_DSN", "")
    if os.environ.get("HYPERION_ALLOW_REMOTE_DB") == "1":
        return
    host = urlparse(dsn).hostname if "://" in dsn else conninfo_to_dict(dsn).get("host")
    hosts = {h.strip() for h in (host or "").split(",")}
    if not all(h in LOCAL_HOSTS or h.startswith("/") for h in hosts):
        raise ToolError(f"refusing non-local database host {host!r}: Saarthi is local only (set HYPERION_ALLOW_REMOTE_DB=1 to override)")


def _req(args: dict, *keys: str) -> list:
    missing = [k for k in keys if args.get(k) in (None, "")]
    if missing:
        raise ToolError(f"missing required argument(s): {', '.join(missing)}")
    return [args[k] for k in keys]


def _existing_file(p: str) -> Path:
    path = Path(p).expanduser()
    if not path.is_file():
        raise ToolError(f"file not found: {p}")
    return path


def dpr_register(conn, args, emb):
    project, pdf, doc_type = _req(args, "project", "pdf", "doc_type")
    return registry.register_document(conn, project, _existing_file(pdf), doc_type, args.get("revision", "R0"))


def dpr_ingest(conn, args, emb):
    (rev,) = _req(args, "revision_id")
    return registry.ingest_revision(conn, rev, embedder=emb, force=bool(args.get("force", False)))


def std_ingest(conn, args, emb):
    pdf, url, edition = _req(args, "pdf", "source_url", "edition")
    return standards.ingest_standard(conn, _existing_file(pdf), url, expected={"edition": edition}, embedder=emb)


def dpr_facts(conn, args, emb):
    (project,) = _req(args, "project")
    rows = facts.active_facts(conn, project, args.get("prefix"))
    rows = [{**r, "doc_id": str(r["revision_id"]) if r.get("revision_id") else r.get("doc_id"), "page": r["pdf_page_index"] + 1, "cite": rag.cite(r.get("filename"), r["pdf_page_index"], r.get("printed_page_label"))} for r in rows]
    return {"project": project, "count": len(rows), "facts": rows,
            "note": "page = physical PDF page (1-based); printed_page_label = number printed on the page; cite = ready citation"}


def dpr_evidence_search(conn, args, emb):
    project, query = _req(args, "project", "query")
    out = rag.search(conn, "evidence", query, project_id=project, embedder=emb)
    for r in out.get("results") or []:  # P0-2: chips open the cited revision via /api/dpr/doc/<doc_id>
        if r.get("revision_id"):
            r["doc_id"] = r["revision_id"]
    return out


def dpr_standards_search(conn, args, emb):
    query, edition = _req(args, "query", "edition")
    out = rag.search(conn, "standards", query, edition=edition, embedder=emb)
    ed = conn.execute("SELECT id FROM standards.editions WHERE edition=%s", (edition,)).fetchone()
    for r in out.get("results") or []:  # P0-2: IRC chips open the standard PDF (edition id) at the clause page
        if ed:
            r["doc_id"] = str(ed["id"])
    return out


def dpr_applicability(conn, args, emb):
    (project,) = _req(args, "project")
    return applicability.resolve_irc37(conn, project)


def dpr_validate(conn, args, emb):
    if args.get("project"):
        _setup(project_setup.require_complete, conn, args["project"])
    (project,) = _req(args, "project")
    cov = args.get("coverage")
    if cov is not None and (not isinstance(cov, list) or len(cov) != 2):
        raise ToolError("coverage must be [from_chainage, to_chainage]")
    rules.ensure_cards(conn)  # a rule card added to the repo (e.g. XDOC-SCH-01) runs without a separate `rules load`
    # P0-1: this pass replaces the previous one. Remember officer decisions so an unchanged finding keeps them.
    prior = {(r["rule_id"], r["rule_version"], r["message"]): r["review_status"] for r in conn.execute(
        "SELECT v.rule_id, v.rule_version, f.message, f.review_status FROM validation.findings f "
        "JOIN validation.validation_runs v ON v.id=f.validation_run_id "
        "WHERE v.project_id=%s AND v.superseded_at IS NULL AND f.review_status<>'open'", (project,)).fetchall()}
    conn.execute("UPDATE validation.validation_runs SET superseded_at=now() WHERE project_id=%s AND superseded_at IS NULL", (project,))
    # R1 (owner 13 Dec 2026): the re-run supersedes every group, so it runs every group (T2P, TCS, XDOC incl. TCS-C7), same as CLI validate.
    res = t2p.run(conn, project) + tcs.run(conn, project, tuple(cov) if cov else None) + xdoc.run(conn, project)
    for (rid, rver, msg), status in prior.items():
        conn.execute("UPDATE validation.findings f SET review_status=%s FROM validation.validation_runs v "
                     "WHERE v.id=f.validation_run_id AND v.project_id=%s AND v.superseded_at IS NULL "
                     "AND v.rule_id=%s AND v.rule_version=%s AND f.message=%s", (status, project, rid, rver, msg))
    states = [r["state"] for r in res]
    return {"project": project, "counts": {s: states.count(s) for s in sorted(set(states))},
            "finding_ids": [r["finding_id"] for r in res if r["finding_id"]],
            "lineage_violations": findings.lineage_violations(conn, project)}


def _findings(conn, project, finding_id=None):
    sql = ("SELECT f.id, f.state, f.severity, f.message, f.review_status, v.rule_id, v.rule_version, v.computed, "
           "ru.title, ru.module, ru.approval_status, ru.internal_consistency "
           "FROM validation.findings f JOIN validation.validation_runs v ON v.id=f.validation_run_id "
           "JOIN validation.rules ru ON (ru.id, ru.version)=(v.rule_id, v.rule_version) WHERE v.project_id=%s")
    if not finding_id:
        sql += " AND v.superseded_at IS NULL"  # P0-1: live pass only (a direct id lookup still resolves old findings)
    params = [project]
    if finding_id:
        sql += " AND f.id=%s"
        params.append(finding_id)
    out = []
    # doc_id = core.document_revisions.id of the cited revision (the view carries its sha256, not its id).
    rev_ids = {r["sha256"]: str(r["id"]) for r in conn.execute(
        "SELECT r.id, r.sha256 FROM core.document_revisions r JOIN core.source_documents d ON d.id=r.source_document_id WHERE d.project_id=%s",
        (project,)).fetchall()}
    # Two-pane finding view (owner 13 Dec 2026): the clause pane opens the registered standard edition at the clause page.
    ed_ids = {r["edition"]: str(r["id"]) for r in conn.execute("SELECT id, edition FROM standards.editions").fetchall()}
    seen = set()
    for f in conn.execute(sql + " ORDER BY ru.module, v.rule_id, f.created_at DESC", params).fetchall():
        key = (f["rule_id"], f["rule_version"], f["message"])
        if key in seen:  # guard: never show the same finding twice
            continue
        seen.add(key)
        lin = findings.lineage(conn, f["id"])
        clause = next(({"standard": l["standard_id"], "edition": l["edition"], "clause_no": l["clause_no"], "page": l["clause_page"],
                        "edition_id": ed_ids.get(l["edition"])}
                       for l in lin if l["clause_no"]), None)
        out.append({**f, "clause": clause, "evidence": [
            {"document": l["filename"], "doc_id": rev_ids.get(l["revision_sha256"]), "revision": l["revision_label"], "revision_sha256": l["revision_sha256"],
             "pdf_page_index": l["pdf_page_index"], "printed_page": l["printed_page_label"],
             "page": None if l["pdf_page_index"] is None else l["pdf_page_index"] + 1,
             "cite": rag.cite(l["filename"], l["pdf_page_index"], l["printed_page_label"]), "label": l["label"],
             "raw_value": l["raw_value"], "normalized_value": l["normalized_value"], "unit": l["unit"], "bbox": l["bbox"],
             "fact_status": l["fact_status"], "engine": l["engine"], "extraction_mode": l["extraction_mode"],
             "applicability": l["applicability"]} for l in lin],
            "lineage_problem": conn.execute("SELECT validation.check_finding_lineage(%s) p", (f["id"],)).fetchone()["p"]})
    return out


def dpr_findings(conn, args, emb):
    (project,) = _req(args, "project")
    rows = _findings(conn, project, args.get("finding_id"))
    return {"project": project, "count": len(rows), "findings": rows}


def dpr_review(conn, args, emb):
    finding_id, action, reviewer = _req(args, "finding_id", "action", "reviewer")
    if action not in REVIEW_ACTIONS and action != "comment":
        raise ToolError("action must be accept, modify, reject or comment")
    if action in ("modify", "reject") and not args.get("reason"):
        raise ToolError(f"{action} needs a reason")
    prev = conn.execute("SELECT state, message, review_status FROM validation.findings WHERE id=%s", (finding_id,)).fetchone()
    if prev is None:
        raise ToolError(f"unknown finding {finding_id}")
    if args.get("project") and not conn.execute(  # T8.5 follow-up: /p/:project writes only that project's findings
            "SELECT 1 FROM validation.findings f JOIN validation.validation_runs v ON v.id=f.validation_run_id "
            "WHERE f.id=%s AND v.project_id=%s", (finding_id, args["project"])).fetchone():
        raise ToolError(f"finding {finding_id} is not in project {args['project']}")
    from psycopg.types.json import Json
    row = conn.execute(
        "INSERT INTO validation.review_decisions (target_type, target_id, action, previous_value, corrected_value, reviewer, reviewer_id, reason) "
        "VALUES ('finding',%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (str(finding_id), action, Json(dict(prev)), Json(args.get("corrected")) if args.get("corrected") is not None else None,
         reviewer, args.get("reviewer_id") or None, args.get("reason"))).fetchone()
    if action in REVIEW_ACTIONS:
        conn.execute("UPDATE validation.findings SET review_status=%s WHERE id=%s", (REVIEW_ACTIONS[action], finding_id))
    return {"decision_id": row["id"], "finding_id": finding_id, "review_status": REVIEW_ACTIONS.get(action, prev["review_status"])}


def dpr_review_history(conn, args, emb):
    """Read-only: the append-only officer decision log (validation.review_decisions) for one finding or a whole
    project, oldest first. The workbench W4 audit trail reads this; decisions are written only by dpr_review."""
    finding_id, project = args.get("finding_id"), args.get("project")
    if not finding_id and not project:
        raise ToolError("finding_id or project is required")
    sql = ("SELECT d.id, d.target_id AS finding_id, d.action, d.corrected_value, d.reviewer, d.reviewer_id, d.reason, d.created_at "
           "FROM validation.review_decisions d WHERE d.target_type='finding'")
    params = []
    if finding_id:
        sql += " AND d.target_id=%s"
        params.append(str(finding_id))
    if project:
        sql += (" AND d.target_id IN (SELECT f.id::text FROM validation.findings f "
                "JOIN validation.validation_runs v ON v.id=f.validation_run_id WHERE v.project_id=%s)")
        params.append(project)
    rows = conn.execute(sql + " ORDER BY d.created_at, d.id", params).fetchall()
    return {"count": len(rows), "decisions": [dict(r) for r in rows]}


def dpr_extract_status(conn, args, emb):
    (project,) = _req(args, "project")
    rows = conn.execute(
        "SELECT er.engine, er.mode, er.vram_check, er.status, count(*) n FROM core.extraction_runs er "
        "JOIN core.document_revisions dr ON dr.id=er.revision_id JOIN core.source_documents sd ON sd.id=dr.source_document_id "
        "WHERE sd.project_id=%s GROUP BY 1,2,3,4 ORDER BY 1,2", (project,)).fetchall()
    return {"project": project, "runs": rows, "live_runs": sum(r["n"] for r in rows if r["mode"] == "live"),
            "note": "mock/replay runs make no hardware claim"}


def dpr_catalog(conn, args, emb):
    """Read-only catalogue for the workbench (Knowledge Base, Documents, Engine screens): what the engine actually
    holds. Standards with clause/chunk counts, rules with approval status and last result, registered documents
    with revision, pages and fact counts, extraction runs, embedding models. Nothing here is invented or cached."""
    (project,) = _req(args, "project")
    standards = conn.execute(
        "SELECT d.standard_id, d.title, d.issuer, e.edition, e.status, e.page_count, e.revision_sha256, "
        "(SELECT count(*) FROM standards.clauses c WHERE c.edition_id=e.id) clauses, "
        "(SELECT count(*) FROM standards.chunks k WHERE k.edition_id=e.id AND k.is_active) chunks, "
        "(SELECT count(*) FROM standards.clauses c WHERE c.edition_id=e.id AND c.verification_status<>'unverified') clauses_verified, "
        "(SELECT count(DISTINCT r.id) FROM validation.rules r WHERE r.edition=e.edition) rules "
        "FROM standards.editions e JOIN standards.documents d ON d.id=e.document_id ORDER BY d.standard_id, e.edition").fetchall()
    rules = conn.execute(
        "SELECT r.id, r.version, r.module, r.title, r.approval_status, r.internal_consistency, r.standard_id, r.edition, r.card->>'severity_on_fail' severity_on_fail, "
        "c.clause_no, (SELECT vr.result_state FROM validation.validation_runs vr WHERE vr.rule_id=r.id AND vr.rule_version=r.version "
        "AND vr.project_id=%s AND vr.superseded_at IS NULL ORDER BY vr.started_at DESC LIMIT 1) last_state, "
        "(SELECT count(*) FROM validation.validation_runs vr WHERE vr.rule_id=r.id AND vr.rule_version=r.version AND vr.project_id=%s AND vr.superseded_at IS NULL) runs "
        "FROM validation.rules r LEFT JOIN standards.clauses c ON c.id=r.clause_id ORDER BY r.module, r.id, r.version",
        (project, project)).fetchall()
    documents = conn.execute(
        "SELECT dr.id, sd.filename, sd.doc_type, sd.format, dr.revision_label, dr.sha256, dr.bytes, dr.page_count, dr.processing_status, "
        "dr.registered_at, "
        "(SELECT count(*) FROM core.page_classifications pc WHERE pc.revision_id=dr.id) pages_classified, "
        "(SELECT count(*) FROM core.page_classifications pc WHERE pc.revision_id=dr.id AND pc.text_layer_usable) pages_text, "
        "(SELECT count(*) FROM core.engineering_facts f WHERE f.revision_id=dr.id AND f.is_active) facts, "
        "(SELECT count(*) FROM core.evidence_chunks ch WHERE ch.revision_id=dr.id AND ch.is_active) chunks "
        "FROM core.document_revisions dr JOIN core.source_documents sd ON sd.id=dr.source_document_id "
        "WHERE sd.project_id=%s AND dr.superseded_by IS NULL ORDER BY sd.doc_type, sd.filename", (project,)).fetchall()
    models = conn.execute("SELECT id, name, revision, dims, is_mock FROM core.embedding_models ORDER BY created_at").fetchall()
    for d in documents:
        d["registered_at"] = d["registered_at"].isoformat() if d.get("registered_at") else None
        d["id"] = str(d["id"])
    return {"project": project, "standards": standards, "rules": rules, "documents": documents,
            "extraction": dpr_extract_status(conn, {"project": project}, None), "embedding_models": models}


def dpr_requirement_review(conn, args, emb):
    """Expert decision on one dynamic requirement (confirm / edit / reject), append-only in review_decisions."""
    req_id, action, reviewer = _req(args, "req_id", "action", "reviewer")
    if action not in ("accept", "modify", "reject"):
        raise ToolError("action must be accept, modify or reject")
    if action in ("modify", "reject") and not args.get("reason"):
        raise ToolError(f"{action} needs a reason")
    from psycopg.types.json import Json
    row = conn.execute(
        "INSERT INTO validation.review_decisions (target_type, target_id, action, corrected_value, reviewer, reviewer_id, reason) "
        "VALUES ('rule',%s,%s,%s,%s,%s,%s) RETURNING id, created_at",
        (_req_target(args.get("project"), req_id), action, Json(args.get("corrected")) if args.get("corrected") is not None else None, reviewer, args.get("reviewer_id") or None, args.get("reason"))).fetchone()
    return {"decision_id": row["id"], "req_id": req_id, "action": action, "at": row["created_at"].isoformat()}


def _req_target(project, req_id) -> str:
    """#26 decision: a requirement decision is per project (it judges that project's DPR evidence against the clause).
    Scoped rows: REQ@<project>|<req_id> (project ids never hold '|'); legacy unscoped rows: REQ:<req_id>."""
    if project is None or project == "":
        return "REQ:" + str(req_id)
    p = str(project)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,59}", p):
        raise ToolError("bad project id")
    return f"REQ@{p}|{req_id}"


def dpr_requirement_decisions(conn, args, emb):
    """Read-only: latest expert decision per dynamic requirement. With project: that project's decisions; with
    include_legacy too, the pre-#26 unscoped decisions fill in requirements the project has not decided yet."""
    def latest(where, params, cut):
        return conn.execute(f"SELECT DISTINCT ON (target_id) substr(target_id, {cut}) AS req_id, action, reviewer, reviewer_id, reason, created_at "
                            f"FROM validation.review_decisions WHERE target_type='rule' AND {where} "
                            "ORDER BY target_id, created_at DESC, id DESC", params).fetchall()
    project = args.get("project") or None
    rows = []
    if not project or args.get("include_legacy"):
        rows += latest("target_id LIKE 'REQ:%%'", (), 5)
    if project:
        prefix = _req_target(project, "")
        rows += latest("left(target_id, %s)=%s", (len(prefix), prefix), len(prefix) + 1)
    return {"decisions": {r["req_id"]: {**dict(r), "created_at": r["created_at"].isoformat()} for r in rows}}


def dpr_ask_log(conn, args, emb):
    """Spec 02 AC2.11: append one Ask question + answer summary + sources to the review log (target_type 'ask')."""
    try:
        return activity.dpr_ask_log(conn, args, emb)
    except activity.AskLogError as e:
        raise ToolError(str(e))


def dpr_activity(conn, args, emb):
    """Spec 02 AC2.10: read-only activity timeline + telemetry rows for one project."""
    try:
        return activity.dpr_activity(conn, args, emb)
    except activity.AskLogError as e:
        raise ToolError(str(e))


def dpr_project_facts(conn, args, emb):
    """Spec 02 AC2.1: (re)read the main report's project identity facts (project.*) from its text layer."""
    (project,) = _req(args, "project")
    return project_facts.run(conn, project)


def _setup(fn, *a):
    try:
        return fn(*a)
    except project_setup.SetupError as e:
        raise ToolError(str(e))


def dpr_setup_projects(conn, args, emb):
    """Spec 03: every project with its completeness (read-only)."""
    return {"projects": project_setup.list_projects(conn)}


def dpr_setup_create(conn, args, emb):
    """Spec 03 AC3.6: create a project (name, NH, state, design chainage)."""
    return _setup(project_setup.create, conn, args)


def dpr_setup_import(conn, args, emb):
    """Spec 03 AC3.7: register + classify every PDF in a folder under HYPERION_IMPORT_ROOT."""
    return _setup(project_setup.import_folder, conn, args)


def dpr_setup_doc_type(conn, args, emb):
    """Spec 03 AC3.8: officer sets a document's type; logged to the review log."""
    return _setup(project_setup.set_doc_type, conn, args)


def dpr_setup_documents(conn, args, emb):
    """Spec 03 AC3.7/3.9: a project's documents with classification + completeness (read-only)."""
    (project,) = _req(args, "project")
    return {"project": project, "documents": project_setup.documents(conn, project), "completeness": project_setup.completeness(conn, project)}


def _job(fn, *a):
    try:
        return fn(*a)
    except jobs.JobError as e:
        raise ToolError(str(e))


def dpr_job_create(conn, args, emb):
    """Spec 08 T8.4: create a background job row (the API starts its runner process)."""
    return _job(jobs.create, conn, args)


def dpr_job_get(conn, args, emb):
    """Spec 08 T8.4: a job's state and progress (scoped to its project)."""
    return _job(jobs.get, conn, args)


def dpr_job_cancel(conn, args, emb):
    """Spec 08 T8.4: ask a job to stop (the runner stops between documents; the API sends SIGTERM after 4 s)."""
    return _job(jobs.request_cancel, conn, args)


def _kb(fn, *a):
    try:
        return fn(*a)
    except kb_import.KbError as e:
        raise ToolError(str(e))


def dpr_kb_import(conn, args, emb):
    """Spec 04 AC4.1-4.2: import an IRC or MoRTH standard PDF (path under HYPERION_IMPORT_ROOT) with a parse report."""
    return _kb(kb_import.ingest, conn, args, emb)


def dpr_kb_rule_review(conn, args, emb):
    """Spec 04 AC4.3: expert Confirm (accept) / Reject a rule; append-only review log."""
    return _kb(kb_import.rule_review, conn, args)


def dpr_kb_overview(conn, args, emb):
    """Spec 04 AC4.2/4.5: parse reports per edition + codes the project's DPR cites that the library lacks (read-only)."""
    return kb_import.overview(conn, args.get("project"))



# ---------- Spec 14: BOQ cost check (deterministic calculators; the language model never guesses a calculation, it calls these and explains the results) ----------

def _boq_refs(conn, project):
    """PDF-side references for the length checks: TCS rows (tcs.row facts) and the project extent."""
    import json as _json
    from .normalize import chainage_to_m
    rows = []
    for r in conn.execute("SELECT raw_value FROM core.fact_current WHERE project_id=%s AND parameter_code='tcs.row'", (project,)).fetchall():
        d = _json.loads(r["raw_value"])
        a, b = chainage_to_m(str(d.get("from"))), chainage_to_m(str(d.get("to")))
        if a is not None and b is not None:
            rows.append({"from_m": str(a), "to_m": str(b)})
    pf = {r["parameter_code"]: r["raw_value"] for r in conn.execute(
        "SELECT parameter_code, raw_value FROM core.fact_current WHERE project_id=%s AND parameter_code IN "
        "('project.chainage_start','project.chainage_end')", (project,)).fetchall()}
    lo, hi = chainage_to_m(str(pf.get("project.chainage_start", ""))), chainage_to_m(str(pf.get("project.chainage_end", "")))
    cov = (lo, hi) if lo is not None and hi is not None else None
    design = (hi - lo) if cov else None
    return rows or None, design, cov


def _dsoffice(argv: list[str], timeout: int = 300):
    """Run the DSH office-kit CLI (`dsoffice ...`) from HYPERION_DSOFFICE_DIR; None when the kit is not configured."""
    import subprocess
    kit = os.environ.get("HYPERION_DSOFFICE_DIR")
    if not kit:
        return None
    node_bin = os.environ.get("SAARTHI_DSH_NODE")
    env = dict(os.environ)
    if node_bin:
        env["PATH"] = str(Path(node_bin).parent) + os.pathsep + env.get("PATH", "")
    return subprocess.run(["npx", "--no-install", "dsoffice", *argv], cwd=kit, capture_output=True, text=True, timeout=timeout, env=env)


def _dsoffice_recalc(src: str, out: str) -> dict:
    """Engine 2: DSH office-kit / libreoffice-kit `dsoffice recalculate` (HYPERION_DSOFFICE_DIR holds the kit)."""
    import subprocess
    kit = os.environ.get("HYPERION_DSOFFICE_DIR")
    if not kit:
        return {"ok": False, "error": "HYPERION_DSOFFICE_DIR not set; engine 2 not run"}
    node_bin = os.environ.get("SAARTHI_DSH_NODE")
    env = dict(os.environ)
    if node_bin:
        env["PATH"] = str(Path(node_bin).parent) + os.pathsep + env.get("PATH", "")
    Path(out).unlink(missing_ok=True)  # dsoffice refuses to overwrite: a re-run replaces the previous recalc
    r = subprocess.run(["npx", "--no-install", "dsoffice", "recalculate", "--input", src, "--output", out],
                       cwd=kit, capture_output=True, text=True, timeout=300, env=env)
    return {"ok": r.returncode == 0 and Path(out).exists(), "error": (r.stdout + r.stderr)[-300:] if r.returncode else None}


def _doc_public(d: dict | None) -> dict | None:
    """Catalog entry of the cost workbook as the UI and Ask see it (no local path)."""
    if not d:
        return None
    return {"id": str(d["id"]), "filename": d["filename"], "doc_type": d["doc_type"], "format": d["format"],
            "revision_label": d["revision_label"], "sha256": d["sha256"], "sheets": d["page_count"],
            "processing_status": d["processing_status"]}


def _boq_workbook(conn, project: str, path: str | None = None) -> tuple[Path, dict | None]:
    """Spec 14 (owner 13 Dec 2026): the workbook the BOQ tools read is the project's cost_estimate document in the
    catalog (its registered file); a `path` (HYPERION_BOQ_WORKBOOK) is the fallback when the catalog has none on disk."""
    doc = registry.cost_workbook(conn, project)
    if doc and Path(doc["storage_uri"]).is_file():
        return Path(doc["storage_uri"]), doc
    if path:
        return _existing_file(path), None
    raise ToolError("no cost workbook: none registered in this project's documents and no path given")


def dpr_boq_register(conn, args, emb):
    """Register the BOQ cost workbook (.xlsx) as a project document (cost_estimate, sheets as pages), keyed on its sha256.
    Idempotent: the workbench calls it at start-up and on project load, dpr_boq_check calls it on every run."""
    project, path = _req(args, "project", "path")
    snap = boq.load(project) or {}
    try:
        doc = registry.register_cost_workbook(conn, project, _existing_file(path), checked_sha=(snap.get("workbook") or {}).get("sha256"))
    except ValueError as e:
        raise ToolError(str(e))
    return {"project": project, "new": doc["new"], "document": _doc_public(doc)}


def dpr_boq_check(conn, args, emb):
    """Run every BOQ check on a cost workbook (.xlsx) and keep the snapshot. Engine 1 = Python Decimal,
    engine 2 = DSH office-kit LibreOffice recalculation of the checks workbook; results only count when both agree.
    The workbook is the project's cost document in the catalog; a given `path` is registered first (ingest path)."""
    (project,) = _req(args, "project")
    if args.get("path"):
        try:
            registry.register_cost_workbook(conn, project, _existing_file(args["path"]))
        except ValueError as e:
            raise ToolError(str(e))
    src, _doc = _boq_workbook(conn, project, args.get("path"))
    pdf_rows, design, cov = _boq_refs(conn, project)
    from .locator import default_llm
    snap = boq.run(str(src), design_m=design, pdf_rows=pdf_rows, coverage=cov, llm=default_llm()[0])
    d = boq.store_dir()
    chk = boq.build_checks_xlsx(snap, str(d / f"{project}-checks.xlsx"))
    rc = _dsoffice_recalc(chk, str(d / f"{project}-checks-recalc.xlsx"))
    if rc["ok"]:
        snap["engine2"] = boq.read_engine2(snap, str(d / f"{project}-checks-recalc.xlsx"))
    else:
        snap["engine2"] = {"agree": None, "error": rc["error"], "engine": "dsh-office-kit (LibreOffice)"}
    boq.apply_engine2(snap)  # R2: final only when both engines ran and agree
    from datetime import datetime, timezone
    snap["project"], snap["run_at"] = project, datetime.now(timezone.utc).isoformat(timespec="seconds")
    doc = registry.register_cost_workbook(conn, project, src, checked_sha=snap["workbook"]["sha256"])  # read by Saarthi -> ingested
    snap["workbook"]["document_id"] = str(doc["id"])
    boq.save(project, snap)
    return dpr_boq_findings(conn, {"project": project}, emb)


def dpr_boq_findings(conn, args, emb):
    """BOQ check results for a project (formula, cited inputs, computed values). Quote numbers exactly; never recompute."""
    (project,) = _req(args, "project")
    snap = boq.load(project)
    doc = _doc_public(registry.cost_workbook(conn, project))  # the catalog entry the checks belong to
    if doc and snap:
        doc["checked"] = doc["sha256"] == (snap.get("workbook") or {}).get("sha256")  # False: results are for another revision
    if not snap:
        return {"project": project, "workbook": None, "document": doc, "checks": [], "note": "no cost workbook checked yet"}
    boq.apply_engine2(snap)  # R2: snapshots saved before the rule (or without engine2) never read as final
    return {"project": project, "workbook": snap["workbook"], "document": doc, "run_at": snap.get("run_at"), "engine2": snap.get("engine2"),
            "checks": snap["checks"], "note": "numbers are tool output: quote them exactly, never recompute"}


def dpr_boq_items(conn, args, emb):
    """BOQ items with Quantity, Rate, Amount, recomputed Qty×Rate and status; filter by sheet and/or state."""
    (project,) = _req(args, "project")
    snap = boq.load(project) or {}
    items = snap.get("items", [])
    if args.get("sheet"):
        items = [i for i in items if i["sheet"] == args["sheet"]]
    if args.get("state"):
        items = [i for i in items if i["state"] == args["state"]]
    lim = max(1, min(int(args.get("limit", 200)), 500))
    return {"project": project, "count": len(items), "items": items[:lim], "sheet_totals": snap.get("sheet_totals", []),
            "recap": snap.get("recap"), "tcs": snap.get("tcs", [])}


def _render_range(src: str, sheet: str, rng: str, out_dir: Path) -> dict:
    import json as _json, shutil
    man = out_dir / "manifest.json"
    if not man.exists():
        shutil.rmtree(out_dir, ignore_errors=True)
        r = _dsoffice(["render", "--input", src, "--output-dir", str(out_dir), "--sheet", sheet, "--range", rng], timeout=240)
        if r is None:
            raise ToolError("HYPERION_DSOFFICE_DIR not set; cell render unavailable")
        if r.returncode or not man.exists():
            shutil.rmtree(out_dir, ignore_errors=True)
            raise ToolError(f"office-kit render failed: {(r.stdout + r.stderr)[-200:]}")
    return _json.loads(man.read_text())["images"][0]


def dpr_boq_cell(conn, args, emb):
    """Picture of a cited BOQ cell: DSH office-kit (LibreOffice) renders the range around `ref` from the consultant
    workbook, with the cited cell's box. Display only; the numbers come from dpr_boq_findings / dpr_boq_items."""
    import hashlib as _h
    project, ref = _req(args, "project", "ref")
    src, _doc = _boq_workbook(conn, project, args.get("path"))
    try:
        w = boq.cell_window(str(ref))
    except ValueError as e:
        raise ToolError(str(e))
    sha = _h.sha256(src.read_bytes()).hexdigest()[:16]
    d = boq.store_dir() / "render"
    d.mkdir(parents=True, exist_ok=True)
    copy = d / f"{sha}-saved-values.xlsx"
    if not copy.exists():
        boq.render_copy(str(src), str(copy))
    key = _h.sha256(f"{w['sheet']}!{w['range']}|{w['cited']}".encode()).hexdigest()[:16]
    area = _render_range(str(copy), w["sheet"], w["range"], d / f"{sha}-sv-{key}-range")
    cell = _render_range(str(copy), w["sheet"], w["cited"], d / f"{sha}-sv-{key}-cell")
    return {"project": project, "ref": ref, "sheet": w["sheet"], "range": w["range"], "cited": w["cited"], "png": area["path"],
            "width": area["width"], "height": area["height"], "outline": boq.outline_px(area["rectangle"], cell["rectangle"], area["width"]),
            "engine": "dsh-office-kit (LibreOffice) render", "note": "picture of the consultant workbook; quote numbers from dpr_boq_findings"}


TOOLS = {f.__name__: f for f in (dpr_job_create, dpr_job_get, dpr_job_cancel, dpr_register, dpr_ingest, std_ingest, dpr_facts, dpr_evidence_search, dpr_standards_search,
                                 dpr_applicability, dpr_validate, dpr_findings, dpr_review, dpr_review_history,
                                 dpr_extract_status, dpr_catalog, dpr_requirement_review, dpr_requirement_decisions,
                                 dpr_ask_log, dpr_activity, dpr_project_facts, dpr_setup_projects, dpr_setup_create,
                                 dpr_setup_import, dpr_setup_doc_type, dpr_setup_documents, dpr_kb_import,
                                 dpr_kb_rule_review, dpr_kb_overview, dpr_boq_register, dpr_boq_check, dpr_boq_findings, dpr_boq_items, dpr_boq_cell)}
WRITES = {"dpr_boq_register", "dpr_boq_check", "dpr_job_create", "dpr_job_cancel", "dpr_kb_import", "dpr_kb_rule_review", "dpr_setup_create", "dpr_setup_import", "dpr_setup_doc_type", "dpr_ask_log", "dpr_project_facts", "dpr_register", "dpr_ingest", "std_ingest", "dpr_applicability", "dpr_validate", "dpr_review", "dpr_requirement_review",
          "dpr_evidence_search", "dpr_standards_search"}  # searches log a retrieval_run row


def run_tool(conn, name: str, args: dict, embedder=None) -> dict:
    if name not in TOOLS:
        raise ToolError(f"unknown tool {name!r}; known: {', '.join(sorted(TOOLS))}")
    if not isinstance(args, dict):
        raise ToolError("tool arguments must be a JSON object")
    try:
        needs = name in ("dpr_kb_import", "dpr_ingest", "std_ingest", "dpr_evidence_search", "dpr_standards_search")
        out = TOOLS[name](conn, args, embedder or (get_embedder() if needs else None))
        conn.commit() if name in WRITES else conn.rollback()
        return out
    except Exception:
        conn.rollback()
        raise


_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def document_path(conn, doc_id: str, project: str | None = None) -> str:
    """Local path of a registered revision (doc_id = core.document_revisions.id). Only registered paths are
    returned, never one built from the caller's input, so there is no path traversal; ToolError if unknown/missing.
    #26: with project (the /p/:project/doc route) a DPR revision must belong to that project
    (core.source_documents.project_id); another project's id answers "unknown document". Standard editions are
    shared across projects and stay readable."""
    if not isinstance(doc_id, str) or not _UUID.match(doc_id):
        raise ToolError("unknown document")
    if project:
        row = conn.execute("SELECT dr.storage_uri FROM core.document_revisions dr JOIN core.source_documents sd "
                           "ON sd.id=dr.source_document_id WHERE dr.id=%s AND sd.project_id=%s", (doc_id, project)).fetchone()
        if row is None and conn.execute("SELECT 1 FROM core.document_revisions WHERE id=%s", (doc_id,)).fetchone():
            raise ToolError("unknown document")
    else:
        row = conn.execute("SELECT storage_uri FROM core.document_revisions WHERE id=%s", (doc_id,)).fetchone()
    if row is None:  # P0-2: a registered standard edition (IRC chips); still only registered paths
        row = conn.execute("SELECT storage_uri FROM standards.editions WHERE id=%s", (doc_id,)).fetchone()
    if row is None or not row["storage_uri"] or not os.path.isfile(row["storage_uri"]):
        raise ToolError("unknown document")
    return row["storage_uri"]


def export_workbench(conn, project: str) -> dict:
    """Snapshot for the workbench (read-only). Contains project data: write it outside git."""
    fs = _findings(conn, project)
    states = [f["state"] for f in fs]
    return {"schema": "hyperion.workbench.v1", "project": project, "sample": False,
            "summary": {"findings": len(fs), "by_state": {s: states.count(s) for s in sorted(set(states))},
                        "lineage_violations": sum(1 for f in fs if f["lineage_problem"])},
            "extraction": dpr_extract_status(conn, {"project": project}, None), "findings": fs}
