"""Spec 02 AC2.10 / AC2.11: the Ask log and the project's activity + telemetry, from rows the engine already keeps.

* ``dpr_ask_log`` (write) appends one Ask question and its answer summary, sources, mode, model, duration and
  tokens (when the model reported them) to the append-only review log (validation.review_decisions,
  target_type 'ask', target_id = project). The reviewer comes from the bridge, never from the page.
* ``dpr_activity`` (read-only) returns two views of the same records:
    events    - a friendly timeline: documents registered, ingestion, extraction, check runs, officer decisions,
                expert rule decisions, Ask questions with their sources.
    telemetry - one row per recorded tool run: tool, target, duration, status, model, tokens (null when unknown).
  Nothing is estimated: a duration is shown only when both start and finish were recorded.
"""
from __future__ import annotations

ASK_MODES = ("model", "tools", "offline")
MAX_SOURCES = 24


class AskLogError(ValueError):
    pass


def _s(v, n):
    return v.strip()[:n] if isinstance(v, str) else ""


def ask_log_entry(args: dict) -> dict:
    """Validate and normalise a dpr_ask_log payload. Raises AskLogError on a bad request."""
    project, question, reviewer = _s(args.get("project"), 120), _s(args.get("question"), 2000), _s(args.get("reviewer"), 120)
    if not project:
        raise AskLogError("project is required")
    if not question:
        raise AskLogError("question is required")
    if not reviewer:
        raise AskLogError("reviewer is required")
    mode = args.get("mode") if args.get("mode") in ASK_MODES else "tools"
    sources = []
    for s in (args.get("sources") or [])[:MAX_SOURCES]:
        if not isinstance(s, dict) or not _s(s.get("doc"), 300):
            continue
        page = s.get("page")
        sources.append({"doc": _s(s.get("doc"), 300), "page": int(page) if isinstance(page, (int, float)) and page >= 0 else None,
                        "doc_id": _s(s.get("doc_id"), 64) or None})
    ms = args.get("ms")
    tok = args.get("tokens")
    return {"project": project, "reviewer": reviewer, "value": {
        "question": question, "answer": _s(args.get("answer"), 1200) or None, "sources": sources, "mode": mode,
        "model": _s(args.get("model"), 120) or None, "tools": [t for t in (_s(x, 60) for x in (args.get("tools") or [])[:8]) if t],
        "ms": round(float(ms)) if isinstance(ms, (int, float)) and ms >= 0 else None,
        "tokens": int(tok) if isinstance(tok, (int, float)) and tok >= 0 else None,
        "error": _s(args.get("error"), 300) or None,
        "feedback": {"vote": fb["vote"]} if isinstance(fb := args.get("feedback"), dict) and fb.get("vote") in ("up", "down") else None}}


def dpr_ask_log(conn, args, emb):
    e = ask_log_entry(args)
    from psycopg.types.json import Json
    row = conn.execute(
        "INSERT INTO validation.review_decisions (target_type, target_id, action, corrected_value, reviewer, reason) "
        "VALUES ('ask',%s,'comment',%s,%s,NULL) RETURNING id, created_at", (e["project"], Json(e["value"]), e["reviewer"])).fetchone()
    return {"id": str(row["id"]), "at": row["created_at"].isoformat(), "project": e["project"]}


def _iso(v):
    return v.isoformat() if hasattr(v, "isoformat") else v


def _ms(a, b):
    try:
        return round((b - a).total_seconds() * 1000) if a and b else None
    except TypeError:
        return None


def dpr_activity(conn, args, emb):
    project = _s(args.get("project"), 120)
    if not project:
        raise AskLogError("project is required")
    limit = max(1, min(int(args.get("limit") or 400), 2000))
    ev, tel = [], []

    for r in conn.execute(
            "SELECT dr.registered_at at, sd.filename, sd.doc_type, dr.revision_label, dr.page_count, dr.id::text doc_id "
            "FROM core.document_revisions dr JOIN core.source_documents sd ON sd.id=dr.source_document_id "
            "WHERE sd.project_id=%s AND dr.registered_at IS NOT NULL ORDER BY dr.registered_at", (project,)).fetchall():
        ev.append({"at": _iso(r["at"]), "kind": "import", "title": f"Document registered: {r['filename'].split('__')[-1]}",
                   "detail": f"{r['doc_type']} · {r['revision_label']} · {r['page_count']} pages", "sources": [{"doc": r["filename"], "page": 1, "doc_id": r["doc_id"]}]})

    for r in conn.execute(
            "SELECT ir.started_at, ir.finished_at, ir.status, ir.pipeline_version, sd.filename FROM core.ingestion_runs ir "
            "JOIN core.document_revisions dr ON dr.id=ir.revision_id JOIN core.source_documents sd ON sd.id=dr.source_document_id "
            "WHERE sd.project_id=%s ORDER BY ir.started_at", (project,)).fetchall():
        tel.append({"at": _iso(r["started_at"]), "tool": "dpr_ingest", "target": r["filename"], "ms": _ms(r["started_at"], r["finished_at"]),
                    "status": r["status"], "model": r["pipeline_version"], "tokens": None})
    ing = conn.execute(
        "SELECT min(ir.started_at) s, max(ir.finished_at) f, count(*) n, count(*) FILTER (WHERE ir.status='ok') ok FROM core.ingestion_runs ir "
        "JOIN core.document_revisions dr ON dr.id=ir.revision_id JOIN core.source_documents sd ON sd.id=dr.source_document_id WHERE sd.project_id=%s",
        (project,)).fetchone()
    if ing and ing["n"]:
        ev.append({"at": _iso(ing["s"]), "kind": "import", "title": f"Read {ing['n']} document{'s' if ing['n'] != 1 else ''} (text layer, pages, passages)",
                   "detail": f"{ing['ok']} of {ing['n']} finished ok", "sources": []})

    for r in conn.execute(
            "SELECT er.stage, er.engine, er.mode, er.model_revision, er.status, count(*) n, count(DISTINCT er.revision_id) docs, "
            "min(er.started_at) s, max(er.finished_at) f FROM core.extraction_runs er JOIN core.document_revisions dr ON dr.id=er.revision_id "
            "JOIN core.source_documents sd ON sd.id=dr.source_document_id WHERE sd.project_id=%s "
            "GROUP BY 1,2,3,4,5 ORDER BY min(er.started_at), 1", (project,)).fetchall():
        model = r["engine"] + (f" @ {r['model_revision'][:12]}" if r["model_revision"] else "")
        tel.append({"at": _iso(r["s"]), "tool": f"extract · {r['stage']}", "target": f"{r['docs']} documents · {r['n']} runs ({r['mode']})",
                    "ms": _ms(r["s"], r["f"]), "status": r["status"], "model": model, "tokens": None})
        ev.append({"at": _iso(r["s"]), "kind": "extraction", "title": f"Extraction {r['stage']}: {r['engine']} ({r['mode']})",
                   "detail": f"{r['n']} runs over {r['docs']} documents, {r['status']}", "sources": []})

    for r in conn.execute(
            "SELECT date_trunc('minute', v.started_at) m, (v.superseded_at IS NULL) live, count(DISTINCT v.id) n, count(f.id) findings, "
            "count(f.id) FILTER (WHERE f.state='Failed') failed, count(f.id) FILTER (WHERE f.state='Passed') passed, "
            "count(f.id) FILTER (WHERE f.state NOT IN ('Failed','Passed')) other, count(DISTINCT v.rule_id) rules "
            "FROM validation.validation_runs v LEFT JOIN validation.findings f ON f.validation_run_id=v.id "
            "WHERE v.project_id=%s GROUP BY 1,2 ORDER BY 1", (project,)).fetchall():
        ev.append({"at": _iso(r["m"]), "kind": "check_run", "title": f"Checks run: {r['rules']} rules, {r['findings']} results",
                   "detail": f"{r['failed']} failed, {r['passed']} passed, {r['other']} other ({r['n']} rule runs)" + ("" if r["live"] else " · superseded by a later run"),
                   "sources": []})
    for r in conn.execute(
            "SELECT v.started_at, v.rule_id, v.rule_version, v.result_state, v.module FROM validation.validation_runs v "
            "WHERE v.project_id=%s AND v.superseded_at IS NULL ORDER BY v.started_at, v.rule_id", (project,)).fetchall():
        tel.append({"at": _iso(r["started_at"]), "tool": "dpr_validate", "target": f"{r['rule_id']}@{r['rule_version']}", "ms": None,
                    "status": r["result_state"], "model": f"rule engine ({r['module']})", "tokens": None})

    for r in conn.execute(
            "SELECT d.created_at, d.action, d.reviewer, d.reason, d.corrected_value, v.rule_id FROM validation.review_decisions d "
            "JOIN validation.findings f ON d.target_type='finding' AND f.id::text=d.target_id JOIN validation.validation_runs v ON v.id=f.validation_run_id "
            "WHERE v.project_id=%s ORDER BY d.created_at", (project,)).fetchall():
        dec = (r["corrected_value"] or {}).get("decision") if isinstance(r["corrected_value"], dict) else None
        ev.append({"at": _iso(r["created_at"]), "kind": "decision", "title": f"Officer decision on {r['rule_id']}: {(dec or r['action']).replace('_', ' ')}",
                   "detail": f"by {r['reviewer']}" + (f" · {r['reason']}" if r["reason"] else ""), "sources": []})
    for r in conn.execute(
            "SELECT created_at, action, reviewer, reason, substr(target_id, 5) req FROM validation.review_decisions "
            "WHERE target_type='rule' AND target_id LIKE 'REQ:%%' ORDER BY created_at").fetchall():
        word = {"accept": "confirmed", "reject": "rejected", "modify": "edited"}.get(r["action"], r["action"])
        ev.append({"at": _iso(r["created_at"]), "kind": "decision", "title": f"IRC rule {word}: {r['req']}",
                   "detail": f"by {r['reviewer']}" + (f" · {r['reason']}" if r["reason"] else ""), "sources": []})

    for r in conn.execute(
            "SELECT id::text id, created_at, reviewer, corrected_value v FROM validation.review_decisions "
            "WHERE target_type='ask' AND target_id=%s ORDER BY created_at", (project,)).fetchall():
        v = r["v"] if isinstance(r["v"], dict) else {}
        ev.append({"at": _iso(r["created_at"]), "kind": "ask", "id": r["id"], "title": v.get("question") or "(question)",
                   "detail": v.get("answer") or (f"Not answered: {v['error']}" if v.get("error") else "No answer recorded"),
                   "reviewer": r["reviewer"], "mode": v.get("mode"), "sources": v.get("sources") or []})
        tel.append({"at": _iso(r["created_at"]), "tool": "ask · " + ("model" if v.get("mode") == "model" else "review tools"),
                    "target": " + ".join(v.get("tools") or []) or (v.get("question") or "")[:80], "ms": v.get("ms"),
                    "status": "error" if v.get("error") else "ok", "model": v.get("model"), "tokens": v.get("tokens")})

    for r in conn.execute(
            "SELECT created_at, corpus, query, abstained, latency_ms, model_ids, top_k FROM validation.retrieval_runs "
            "WHERE project_id=%s OR (project_id IS NULL AND corpus='standards') ORDER BY created_at", (project,)).fetchall():
        lat = r["latency_ms"] if isinstance(r["latency_ms"], dict) else {}
        tel.append({"at": _iso(r["created_at"]), "tool": f"dpr_{r['corpus']}_search", "target": (r["query"] or "")[:80],
                    "ms": round(lat["total"]) if isinstance(lat.get("total"), (int, float)) else None,
                    "status": "no source" if r["abstained"] else "ok", "model": ", ".join(r["model_ids"] or []) or None, "tokens": None})

    ev.sort(key=lambda e: e["at"] or "", reverse=True)
    tel.sort(key=lambda t: t["at"] or "", reverse=True)
    return {"project": project, "events": ev[:limit], "telemetry": tel[:limit], "counts": {"events": len(ev), "telemetry": len(tel)}}
