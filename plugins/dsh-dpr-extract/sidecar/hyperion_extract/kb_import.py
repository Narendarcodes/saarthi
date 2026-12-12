"""Spec 04 (AC4.1-4.5): import an IRC or MoRTH standard into the Knowledge Base, report honestly what was read,
expert Confirm/Reject on rules, and the codes a project's DPR cites that the library lacks.

Text layer only: figures and images are counted and flagged as not read; an equation whose body is not in the
text layer is flagged NEEDS EXTRACTION (same rule as standards.parse_clauses). Local only.
"""
from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path

import pymupdf
from psycopg.types.json import Json

from . import standards
from .db import lineage_event, sha256_file

ISSUERS = ("IRC", "MoRTH")
_IRC = re.compile(r"IRC\s*:\s*(SP\s*:\s*)?(\d+)\s*-\s*(\d{4})")
_MORTH_CLAUSE = re.compile(r"^(\d{3,4}(?:\.\d{1,2}){0,4})\.?\s+(\S.*)$")
_TITLE = re.compile(r"(GUIDELINES|SPECIFICATIONS?|CODE OF PRACTICE|MANUAL|STANDARD)[A-Z ,&()/\-]*", re.I)


class KbError(ValueError):
    pass


def _root() -> Path:
    return Path(os.environ.get("HYPERION_IMPORT_ROOT", "/data/home/saarthi")).resolve()


def _safe_pdf(p: str) -> Path:
    path = Path(str(p or "")).expanduser().resolve()
    if not (_root() in path.parents):
        raise KbError(f"file must be inside {_root()}")
    if not path.is_file() or path.suffix.lower() != ".pdf":
        raise KbError(f"PDF not found: {p}")
    return path


def identify(doc, issuer: str) -> dict:
    head = "\n".join(doc[i].get_text() for i in range(min(12, doc.page_count)))
    title = None
    for line in head.splitlines():
        line = line.strip()
        if 12 <= len(line) <= 160 and _TITLE.search(line) and not line.lower().startswith(("contents", "price")):
            title = re.sub(r"\s+", " ", line).title()
            break
    if issuer == "IRC":
        m = _IRC.search(head)
        if not m:
            return {"standard_id": None, "edition": None, "title": title}
        sp = "SP:" if m.group(1) else ""
        return {"standard_id": f"IRC:{sp}{m.group(2)}", "edition": f"IRC:{sp}{m.group(2)}-{m.group(3)}", "title": title}
    if not re.search(r"ministry\s+of\s+road\s+transport", head, re.I):
        return {"standard_id": None, "edition": None, "title": title}
    rev = re.search(r"\(?\s*(First|Second|Third|Fourth|Fifth|Sixth|Seventh)\s+Revision\s*\)?", head, re.I)
    years = re.findall(r"\b(19[5-9]\d|20[0-4]\d)\b", head)
    sid = "MoRTH:SRBW" if re.search(r"road\s+and\s+bridge\s+works", head, re.I) else "MoRTH:" + re.sub(r"[^A-Z]", "", (title or "DOC").upper())[:12]
    year = max(years) if years else None
    return {"standard_id": sid, "edition": f"{sid}-{year}" if year else None, "title": title,
            "revision_note": f"{rev.group(1).title()} Revision" if rev else None}


def parse(doc, issuer: str) -> list:
    if issuer == "IRC":
        cl = standards.parse_clauses(doc)
        if not cl:  # standards without a "1. INTRODUCTION" heading
            cl = standards.parse_clauses(doc, body_start_marker=r"^1\.?\s+[A-Z]")
        return cl
    clauses, cur, prev = [], None, None
    for pi in range(doc.page_count):
        for l in (x.strip() for x in doc[pi].get_text().splitlines()):
            m = _MORTH_CLAUSE.match(l)
            if m and (prev is None or _after(prev, m.group(1))) and len(m.group(2)) < 120:
                cur = standards.Clause(m.group(1), m.group(2).strip(), pi + 1, None)
                clauses.append(cur)
                prev = m.group(1)
                continue
            if cur is not None and l:
                cur.lines.append(l)
                t = standards._TABLE.match(l)
                if t:
                    cur.tables.append(t.group(1))
    return clauses


def _after(prev: str, cand: str) -> bool:
    a = [int(x) for x in prev.split(".")]
    b = [int(x) for x in cand.split(".")]
    return b > a and b[0] - a[0] <= 100


def ingest(conn, args: dict, embedder=None) -> dict:
    issuer = str(args.get("issuer") or "")
    if issuer not in ISSUERS:
        raise KbError("issuer must be IRC or MoRTH")
    expected = str(args.get("edition") or "").strip()
    if not expected:
        raise KbError("edition is required (e.g. IRC:58-2015), so the file is checked against what you expect")
    pdf = _safe_pdf(args.get("pdf"))
    sha = sha256_file(pdf)
    ex = conn.execute("SELECT id, edition FROM standards.editions WHERE revision_sha256=%s", (sha,)).fetchone()
    if ex:
        return {"edition_id": str(ex["id"]), "edition": ex["edition"], "new": False}
    doc = pymupdf.open(pdf)
    ident = identify(doc, issuer)
    if ident.get("edition") != expected:
        raise KbError(f"edition mismatch: the document says {ident.get('edition') or 'nothing recognisable'}, you entered {expected}")
    clauses = parse(doc, issuer)
    if not clauses:
        raise KbError("no numbered clauses found in the text layer; this PDF may be scanned")
    pages_text = sum(1 for i in range(doc.page_count) if len(doc[i].get_text().strip()) > 40)
    figure_pages = sorted({i + 1 for i in range(doc.page_count) if doc[i].get_images(full=False)})
    title = ident.get("title") or ident["standard_id"]
    d = conn.execute("INSERT INTO standards.documents (standard_id, title, issuer, licence_note) VALUES (%s,%s,%s,%s) "
                     "ON CONFLICT (standard_id) DO UPDATE SET title=COALESCE(standards.documents.title, EXCLUDED.title) RETURNING id",
                     (ident["standard_id"], title, issuer, "All rights reserved; local processing only, no redistribution")).fetchone()
    ed = conn.execute(
        "INSERT INTO standards.editions (document_id, edition, revision_note, publication, source_url, revision_sha256, bytes, page_count, storage_uri, identity_verified_from) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (d["id"], ident["edition"], ident.get("revision_note"), None, str(args.get("source_url") or f"local:{pdf.name}"), sha,
         pdf.stat().st_size, doc.page_count, str(pdf), "text layer of the first 12 pages")).fetchone()
    n_chunks, n_tables, eq_ok, eq_flag = 0, 0, 0, 0
    for c in clauses:
        txt = c.text
        row = conn.execute(
            "INSERT INTO standards.clauses (edition_id, clause_no, parent_clause_no, depth, heading, heading_path, page, printed_page_label, text_sha256, has_table, has_formula, formula_text_layer_ok) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
            (ed["id"], c.no, c.parent, c.depth, c.heading, standards._heading_path(clauses, c), c.page, c.printed,
             hashlib.sha256(txt.encode()).hexdigest(), bool(c.tables), bool(c.equations),
             (all(c.equations.values()) if c.equations else None))).fetchone()
        n_tables += len(c.tables)
        eq_ok += sum(1 for v in c.equations.values() if v)
        eq_flag += sum(1 for v in c.equations.values() if not v)
        for piece in standards._split(f"{ident['edition']} cl. {c.no} {c.heading}\n{txt}"):
            ch = conn.execute("INSERT INTO standards.chunks (clause_id, edition_id, chunk_type, text, page, chunker_version) VALUES (%s,%s,'clause_text',%s,%s,%s) RETURNING id",
                              (row["id"], ed["id"], piece, c.page, standards.CHUNKER_VERSION)).fetchone()
            if embedder is not None:
                embedder.store(conn, "standards.embeddings", ch["id"], piece)
            n_chunks += 1
    report = {"issuer": issuer, "clauses": len(clauses), "tables": n_tables, "equations_text_layer": eq_ok,
              "equations_need_extraction": eq_flag, "pages": doc.page_count, "pages_with_text": pages_text,
              "figure_pages": len(figure_pages), "figure_pages_sample": figure_pages[:10], "passages": n_chunks,
              "embedder": getattr(embedder, "name", None) or ("none" if embedder is None else type(embedder).__name__),
              "embedder_is_mock": bool(getattr(embedder, "is_mock", embedder is None))}
    conn.execute("UPDATE standards.editions SET parse_report=%s WHERE id=%s", (Json(report), ed["id"]))
    lineage_event(conn, None, "standard_ingested", "edition", ed["id"], [], {"sha256": sha, **ident, **report})
    return {"edition_id": str(ed["id"]), "new": True, **ident, "report": report}


def rule_review(conn, args: dict) -> dict:
    rid, action, reviewer = (str(args.get(k) or "") for k in ("rule_id", "action", "reviewer"))
    version = str(args.get("version") or "").strip()[:20]
    if not version:
        raise KbError("version is required")
    if action not in ("accept", "reject"):
        raise KbError("action must be accept or reject")
    reason = str(args.get("reason") or "").strip()[:500]
    if action == "reject" and not reason:
        raise KbError("reject needs a reason")
    r = conn.execute("SELECT approval_status, internal_consistency FROM validation.rules WHERE id=%s AND version=%s", (rid, version)).fetchone()
    if not r:
        raise KbError("unknown rule")
    if action == "accept":
        conn.execute("UPDATE validation.rules SET approval_status='expert_confirmed', approved_by=%s, approved_at=now() WHERE id=%s AND version=%s",
                     (reviewer or "Unidentified", rid, version))
    else:
        conn.execute("UPDATE validation.rules SET approval_status='rejected', approved_by=NULL, approved_at=NULL WHERE id=%s AND version=%s", (rid, version))
    d = conn.execute("INSERT INTO validation.review_decisions (target_type, target_id, action, reviewer, reviewer_id, reason) VALUES ('rule',%s,%s,%s,%s,%s) RETURNING id, created_at",
                     (f"{rid}@{version}", action, reviewer or "Unidentified", args.get("reviewer_id") or None, reason or None)).fetchone()
    return {"rule_id": rid, "version": version, "from": r["approval_status"],
            "to": "expert_confirmed" if action == "accept" else "rejected", "decision_id": str(d["id"]), "at": d["created_at"].isoformat(),
            "note": "Re-run checks for the change to reach findings."}


def overview(conn, project: str | None) -> dict:
    eds = conn.execute("SELECT e.id::text id, e.edition, d.issuer, e.parse_report FROM standards.editions e JOIN standards.documents d ON d.id=e.document_id ORDER BY e.edition").fetchall()
    have = {e["edition"] for e in eds}
    missing = []
    if project:
        from . import dynreq
        try:
            cited = dynreq.cited_standards(conn, project)
        except Exception:
            cited = {}
        missing = [{"code": k, **v} for k, v in sorted(cited.items()) if k not in have]
    return {"editions": [dict(e) for e in eds], "missing": missing}
