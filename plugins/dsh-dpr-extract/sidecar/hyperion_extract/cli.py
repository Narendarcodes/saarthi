"""Sidecar CLI (local only). Usage: python -m hyperion_extract.cli <command> ...  DSN from HYPERION_DSN."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from . import db, registry, rules, standards, t2p, tcs, xdoc, rag, findings
from .embed import HashingEmbedder, backfill, get_embedder
from .tools import ToolError, document_path, ensure_local_dsn, export_workbench, run_tool


def main(argv=None):
    ap = argparse.ArgumentParser(prog="hyperion")
    sp = ap.add_subparsers(dest="cmd", required=True)
    sp.add_parser("migrate")
    a = sp.add_parser("register"); a.add_argument("project"); a.add_argument("pdf"); a.add_argument("doc_type"); a.add_argument("--revision", default="R0"); a.add_argument("--ingest", action="store_true")
    a = sp.add_parser("ingest-standard"); a.add_argument("pdf"); a.add_argument("--source-url", required=True); a.add_argument("--edition", required=True)
    sp.add_parser("load-rules")
    a = sp.add_parser("validate"); a.add_argument("project"); a.add_argument("--coverage", nargs=2)
    a = sp.add_parser("search"); a.add_argument("corpus", choices=["evidence", "standards"]); a.add_argument("query"); a.add_argument("--project"); a.add_argument("--edition")
    a = sp.add_parser("lineage"); a.add_argument("project")
    a = sp.add_parser("tool", help="run one dpr_* tool: JSON object in, JSON object out"); a.add_argument("name"); a.add_argument("args_json", nargs="?", default="{}")
    a = sp.add_parser("doc-path", help="JSON {ok, path} for a registered revision id (workbench evidence viewer)"); a.add_argument("doc_id"); a.add_argument("--project")
    a = sp.add_parser("export-workbench", help="write a workbench snapshot (project data: keep it out of git)"); a.add_argument("project"); a.add_argument("out")
    sp.add_parser("embed-backfill", help="embed active chunks lacking a vector for the configured model (HYPERION_EMBED_MODEL; mock if unset)")
    a = sp.add_parser("replay", help="load reviewed facts from a benchmark package (zip or dir) through a replay map; package data stays out of git")
    a.add_argument("project"); a.add_argument("package"); a.add_argument("--map", required=True, dest="map_path")
    a = sp.add_parser("import-live", help="import a GPU pipeline run folder (facts, page classes, drawings, embeddings) as live extraction runs")
    a.add_argument("project"); a.add_argument("run_dir")
    a = sp.add_parser("relabel", help="fill missing printed page labels from page footers"); a.add_argument("project")
    a = sp.add_parser("gate", help="A9 release gate: writes metrics.json + report.md; exit 1 on FAIL"); a.add_argument("project"); a.add_argument("outdir"); a.add_argument("--repo-root")
    args = ap.parse_args(argv)
    if args.cmd == "tool":
        try:
            ensure_local_dsn()
            payload = json.loads(args.args_json)
            conn = db.connect()
            out = {"ok": True, "tool": args.name, "result": run_tool(conn, args.name, payload)}
        except (ToolError, json.JSONDecodeError, KeyError, RuntimeError) as e:
            print(json.dumps({"ok": False, "tool": args.name, "error": str(e)}))
            return 2
        print(json.dumps(out, default=str))
        return 0
    if args.cmd == "doc-path":
        try:
            ensure_local_dsn()
            print(json.dumps({"ok": True, "path": document_path(db.connect(), args.doc_id, args.project)}))
            return 0
        except (ToolError, RuntimeError) as e:
            print(json.dumps({"ok": False, "error": str(e)}))
            return 2
    ensure_local_dsn()
    conn = db.connect()
    emb = get_embedder() if args.cmd in ("register", "ingest-standard", "search", "embed-backfill") else None
    if args.cmd in ("register", "ingest-standard") and os.environ.get("HYPERION_EMBED_AT_INGEST") == "0":
        emb = None  # vectors come later from import-live (GPU) and embed-backfill
    if args.cmd == "gate":
        from .gate import report_md, run_gate
        res = run_gate(conn, args.project, Path(args.repo_root) if args.repo_root else None)
        conn.rollback()
        out = Path(args.outdir); out.mkdir(parents=True, exist_ok=True)
        (out / "metrics.json").write_text(json.dumps(res, default=str, indent=1))
        (out / "report.md").write_text(report_md(res))
        print(json.dumps({"passed": res["passed"], "blocking": res["blocking"]}))
        return 0 if res["passed"] else 1
    if args.cmd == "export-workbench":
        snap = export_workbench(conn, args.project)
        Path(args.out).write_text(json.dumps(snap, default=str, indent=1))
        print(json.dumps({"written": args.out, **snap["summary"]}))
        return 0
    if args.cmd == "migrate":
        out = db.migrate(conn)
    elif args.cmd == "register":
        out = registry.register_document(conn, args.project, args.pdf, args.doc_type, args.revision)
        if args.ingest and out["new"]:
            out["ingest"] = registry.ingest_revision(conn, out["revision_id"], embedder=emb)
    elif args.cmd == "ingest-standard":
        out = standards.ingest_standard(conn, args.pdf, args.source_url, expected={"edition": args.edition}, embedder=emb)
    elif args.cmd == "replay":
        from .replay import import_package
        out = import_package(conn, args.project, args.package, args.map_path)
    elif args.cmd == "import-live":
        from .live_import import import_run
        out = import_run(conn, args.project, args.run_dir)
    elif args.cmd == "relabel":
        out = registry.relabel_pages(conn, args.project)
    elif args.cmd == "load-rules":
        out = [c["id"] for c in rules.load_cards(conn)]
    elif args.cmd == "validate":
        rules.ensure_cards(conn)
        out = [r["state"] for r in t2p.run(conn, args.project) + tcs.run(conn, args.project, tuple(args.coverage) if args.coverage else None)
               + xdoc.run(conn, args.project)]
        conn.commit()
        out = {s: out.count(s) for s in set(out)}
    elif args.cmd == "search":
        out = rag.search(conn, args.corpus, args.query, project_id=args.project, edition=args.edition, embedder=emb)
        conn.commit()
    elif args.cmd == "embed-backfill":
        out = backfill(conn, emb)
    elif args.cmd == "lineage":
        out = {"violations": findings.lineage_violations(conn, args.project)}
    print(json.dumps(out, default=str, indent=2))


if __name__ == "__main__":
    sys.exit(main())
