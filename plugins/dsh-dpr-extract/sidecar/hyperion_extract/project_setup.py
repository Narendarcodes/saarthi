"""Spec 03 (AC3.6-3.9): create a project, import + classify its DPR documents, officer type changes,
and the completeness gate. Local only; PDFs are read from a folder on this machine under HYPERION_IMPORT_ROOT.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from psycopg.types.json import Json

from . import doc_classify, registry

DOC_TYPES = doc_classify.TYPES


class SetupError(ValueError):
    pass


def import_root() -> Path:
    return Path(os.environ.get("HYPERION_IMPORT_ROOT", "/data/home/saarthi")).resolve()


def project_id_for(name: str, nh: str | None = None) -> str:
    base = (nh or name or "").upper()
    pid = re.sub(r"[^A-Z0-9]+", "", base.replace("NH-", "NH").replace("NH ", "NH"))[:40]
    if not pid:
        raise SetupError("name or NH number is required")
    return pid


def create(conn, args: dict) -> dict:
    name = str(args.get("name") or "").strip()[:200]
    if not name:
        raise SetupError("project name is required")
    nh = str(args.get("nh") or "").strip()[:20] or None
    cfg = {"nh": nh, "state": (str(args.get("state") or "").strip()[:60] or None)}
    for k in ("from_km", "to_km"):
        v = args.get(k)
        if v not in (None, ""):
            try:
                cfg[k] = float(v)
            except (TypeError, ValueError):
                raise SetupError(f"{k} must be a number in km")
    if "from_km" in cfg and "to_km" in cfg and cfg["to_km"] <= cfg["from_km"]:
        raise SetupError("design chainage 'to' must be after 'from'")
    pid = str(args.get("id") or "").strip() or project_id_for(name, nh)
    row = conn.execute("INSERT INTO core.projects (id, name, config) VALUES (%s,%s,%s) "
                       "ON CONFLICT (id) DO NOTHING RETURNING id", (pid, name, Json({"setup": cfg}))).fetchone()
    if row is None:
        raise SetupError(f"a project with id {pid} already exists")
    return {"id": pid, "name": name, "config": cfg}


def _safe_folder(folder: str) -> Path:
    p = Path(str(folder or "")).expanduser().resolve()
    root = import_root()
    if not (p == root or root in p.parents):
        raise SetupError(f"folder must be inside {root}")
    if not p.is_dir():
        raise SetupError(f"folder not found: {folder}")
    return p


def import_folder(conn, args: dict, progress=None) -> dict:
    """progress(i, n, file) is called before each document (T8.4 jobs); with it, each document is committed
    whole (revision + classification) or not at all, so a cancel leaves no half-registered revision."""
    project = str(args.get("project") or "")
    if not conn.execute("SELECT 1 FROM core.projects WHERE id=%s", (project,)).fetchone():
        raise SetupError("unknown project")
    folder = _safe_folder(args.get("folder"))
    office = set(registry.OFFICE_FORMATS) | registry.REJECTED_OFFICE
    pdfs = sorted(p for p in folder.rglob("*") if (p.suffix.lower() == ".pdf" or p.suffix.lower() in office) and p.is_file())[:200]
    if not pdfs:
        raise SetupError("no PDF or Office files in that folder")
    out = []
    for i, pdf in enumerate(pdfs):
        if progress:
            progress(i, len(pdfs), pdf.name)
        try:
            if pdf.suffix.lower() in office:  # Spec 14 B2a: registered as a source; the officer sets its type
                info = registry.office_info(pdf)
                named = doc_classify.classify_text(pdf.name, []) if info["format"] == "xlsx" else {}
                if named.get("doc_type") == registry.COST_DOC_TYPE:  # owner 13 Dec 2026: the BOQ workbook is a cost document
                    c = {"doc_type": registry.COST_DOC_TYPE, "status": "confirmed", "by": "saarthi", "sheets": info["page_count"],
                         "basis": "Excel workbook named as a cost estimate / BOQ: checked on the BOQ tab"}
                else:
                    c = {"doc_type": "other", "status": "needs_review", "basis": "Office source (.xlsx/.pptx): set its type"}
            else:
                c = doc_classify.classify(pdf)
        except Exception as e:  # unreadable or rejected file: still listed, the officer decides
            out.append({"file": pdf.name, "error": f"could not read file: {str(e)[:120]}"})
            continue
        reg = registry.register_document(conn, project, pdf, c["doc_type"], commit=progress is None)
        owner = conn.execute("SELECT sd.project_id FROM core.document_revisions dr JOIN core.source_documents sd ON sd.id=dr.source_document_id "
                             "WHERE dr.id=%s", (reg["revision_id"],)).fetchone()
        if owner and owner["project_id"] != project:
            out.append({"file": pdf.name, "error": f"already imported in project {owner['project_id']} (same file)"})
            continue
        conn.execute("UPDATE core.source_documents sd SET classification=%s FROM core.document_revisions dr "
                     "WHERE dr.source_document_id=sd.id AND dr.id=%s AND sd.project_id=%s",
                     (Json({**c, "by": "saarthi"}), reg["revision_id"], project))
        if progress:
            conn.commit()
        out.append({"file": pdf.name, "revision_id": str(reg["revision_id"]), "new": reg["new"], **c})
    return {"project": project, "folder": str(folder), "documents": out, "completeness": completeness(conn, project)}


def set_doc_type(conn, args: dict) -> dict:
    project, rev, doc_type, reviewer = (str(args.get(k) or "") for k in ("project", "revision_id", "doc_type", "reviewer"))
    if doc_type not in DOC_TYPES:
        raise SetupError(f"doc_type must be one of {', '.join(DOC_TYPES)}")
    row = conn.execute("SELECT sd.id, sd.doc_type, sd.filename, sd.classification FROM core.source_documents sd JOIN core.document_revisions dr "
                       "ON dr.source_document_id=sd.id WHERE dr.id::text=%s AND sd.project_id=%s", (rev, project)).fetchone()
    if not row:
        raise SetupError("unknown document")
    cls = dict(row["classification"] or {})
    cls.update({"doc_type": doc_type, "status": "confirmed", "by": "officer", "reviewer": reviewer or "Unidentified"})
    conn.execute("UPDATE core.source_documents SET doc_type=%s, classification=%s WHERE id=%s", (doc_type, Json(cls), row["id"]))
    d = conn.execute("INSERT INTO validation.review_decisions (target_type, target_id, action, corrected_value, reviewer, reason) "
                     "VALUES ('document',%s,'modify',%s,%s,%s) RETURNING id, created_at",
                     (rev, Json({"project": project, "file": row["filename"], "from": row["doc_type"], "to": doc_type}),
                      reviewer or "Unidentified", f"type {row['doc_type']} -> {doc_type}")).fetchone()
    return {"revision_id": rev, "from": row["doc_type"], "to": doc_type, "decision_id": d["id"], "at": d["created_at"].isoformat(),
            "completeness": completeness(conn, project)}


def documents(conn, project: str) -> list[dict]:
    rows = conn.execute("SELECT dr.id::text revision_id, sd.filename file, sd.doc_type, dr.page_count pages, sd.classification "
                        "FROM core.source_documents sd JOIN core.document_revisions dr ON dr.source_document_id=sd.id "
                        "AND dr.superseded_by IS NULL WHERE sd.project_id=%s ORDER BY sd.filename", (project,)).fetchall()
    out = []
    for r in rows:
        c = r["classification"] or {"status": "confirmed", "by": "legacy", "basis": "registered before Spec 03"}
        out.append({"revision_id": r["revision_id"], "file": r["file"], "pages": r["pages"], "doc_type": r["doc_type"],
                    "status": c.get("status", "confirmed"), "confidence": c.get("confidence"), "basis": c.get("basis"),
                    "evidence": c.get("evidence", []), "alternatives": c.get("alternatives", []), "by": c.get("by")})
    return out


def completeness(conn, project: str) -> dict:
    docs = documents(conn, project)
    pending = [d for d in docs if d["status"] == "needs_officer" or d["doc_type"] == "other" and d["status"] != "confirmed"]
    reasons = []
    if not docs:
        reasons.append("No documents imported")
    if pending:
        reasons.append(f"{len(pending)} document{'s' if len(pending) != 1 else ''} need{'' if len(pending) != 1 else 's'} your check")
    if docs and not any(d["doc_type"] == "main_report" for d in docs):
        reasons.append("No main report")
    return {"complete": not reasons, "reasons": reasons, "documents": len(docs), "pending": len(pending)}


def list_projects(conn) -> list[dict]:
    rows = conn.execute("SELECT id, name, config, created_at FROM core.projects ORDER BY created_at").fetchall()
    return [{"id": r["id"], "name": r["name"], "setup": (r["config"] or {}).get("setup"), "created_at": r["created_at"].isoformat(),
             "completeness": completeness(conn, r["id"])} for r in rows]


def require_complete(conn, project: str) -> None:
    """AC3.9 gate for projects created through the New project flow; engine/CLI-registered projects are not gated."""
    row = conn.execute("SELECT config FROM core.projects WHERE id=%s", (project,)).fetchone()
    if not row or "setup" not in (row["config"] or {}):
        return
    c = completeness(conn, project)
    if not c["complete"]:
        raise SetupError("project is incomplete: " + "; ".join(c["reasons"]))
