"""A10: Standards Corpus ingestion (clause-aware). First target: IRC:37-2018 (Fourth Revision, Nov 2018).

* The edition stored is the printed identity read from the PDF, never the URL filename
  (the law.resource.org URL says 2019; the document says IRC:37-2018).
* Clause numbers are accepted only when they continue the clause sequence (next sibling,
  first child, or an ancestor's next sibling), so table cells such as "1.7" are not clauses.
* Equations whose body is missing from the text layer are flagged formula_text_layer_ok=false
  (Needs extraction). Nothing is filled in.
* All text stays in the local database. The PDF is "all rights reserved": do not commit or
  redistribute it or its extracted text.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf

from .db import lineage_event, sha256_file

CHUNKER_VERSION = "clause/1"
_CLAUSE = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){1,4})\s*(.*)$")
_SECTION = re.compile(r"^(\d{1,2})\.\s+([A-Z][A-Z0-9 ,&()/\-]{2,})$")
_TABLE = re.compile(r"^Table\s+(\d+\.\d+)\b")
_EQ = re.compile(r"\((\d{1,2}\.\d{1,2})\)\s*$")


@dataclass
class Clause:
    no: str
    heading: str
    page: int                 # 1-based PDF page
    printed: str | None
    lines: list[str] = field(default_factory=list)
    tables: list[str] = field(default_factory=list)
    equations: dict = field(default_factory=dict)   # eq no -> bool (body in text layer)

    @property
    def parent(self):
        return self.no.rsplit(".", 1)[0] if "." in self.no else None

    @property
    def depth(self):
        return self.no.count(".") + 1

    @property
    def text(self):
        return "\n".join(self.lines).strip()


def _plausible(prev: str | None, cand: str) -> bool:
    if prev is None:
        return cand in ("1", "1.1")
    p, c = [int(x) for x in prev.split(".")], [int(x) for x in cand.split(".")]
    if c == p + [1]:
        return True                       # first child
    for k in range(len(p), 0, -1):        # next sibling of self or of an ancestor
        if c == p[:k - 1] + [p[k - 1] + 1] or (len(c) == k + 1 and c[:k] == p[:k - 1] + [p[k - 1] + 1] and c[k] == 1):
            return True
    return False


def detect_identity(doc) -> dict:
    head = "\n".join(doc[i].get_text() for i in range(min(12, doc.page_count)))
    m = re.search(r"IRC\s*:\s*(\d+)\s*-\s*(\d{4})", head)
    rev = re.search(r"\(\s*(First|Second|Third|Fourth|Fifth|Sixth) Revision\s*\)", head, re.I)
    year = m.group(2) if m else None
    pubs = re.findall(r"(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})", head)
    pub = next((p for p in reversed(pubs) if p[1] == year), None)  # the edition's own publication month
    return {"standard_id": f"IRC:{m.group(1)}" if m else None, "edition": f"IRC:{m.group(1)}-{m.group(2)}" if m else None,
            "revision_note": f"{rev.group(1).title()} Revision" if rev else None,
            "publication": f"{pub[0]} {pub[1]}" if pub else None}


def parse_clauses(doc, body_start_marker=r"^1\.\s+INTRODUCTION$", stop_marker=r"^(REFERENCES|ANNEX\s*-?\s*I)\b") -> list[Clause]:
    clauses: list[Clause] = []
    cur, started, prev_no = None, False, None
    for pi in range(doc.page_count):
        lines = [l.strip() for l in doc[pi].get_text().splitlines()]
        if not started and any(re.match(body_start_marker, l) for l in lines) and not any(re.match(r"^contents$", l, re.I) for l in lines):
            started = True
        if not started:
            continue
        printed = None
        for j, l in enumerate(lines[:4]):
            if re.fullmatch(r"\d{1,3}", l):
                printed = l
                break
        i = 0
        while i < len(lines):
            l = lines[i]
            if re.match(stop_marker, l) and clauses:
                return clauses
            sec = _SECTION.match(l)
            m = _CLAUSE.match(l)
            no = None
            if sec and _plausible(prev_no, sec.group(1)) :
                no, heading = sec.group(1), sec.group(2).title()
            elif m and _plausible(prev_no, m.group(1)):
                no, heading = m.group(1), m.group(2).strip()
                if not heading and i + 1 < len(lines) and len(lines[i + 1]) < 80 and not lines[i + 1].endswith("."):
                    heading = lines[i + 1]
            if no:
                cur = Clause(no, heading, pi + 1, printed)
                clauses.append(cur)
                prev_no = no
                i += 1
                continue
            if cur is not None and l and l != "IRC:37-2018" and l != printed:
                cur.lines.append(l)
                t = _TABLE.match(l)
                if t:
                    cur.tables.append(t.group(1))
                e = _EQ.search(l)
                if e:
                    window = " ".join(cur.lines[-3:])
                    cur.equations[e.group(1)] = bool(re.search(r"[A-Za-z]\s*=\s*\S+[A-Za-z(]", window))
            i += 1
    return clauses


def ingest_standard(conn, pdf_path: Path, source_url: str, expected: dict | None = None, embedder=None,
                    licence_note="All rights reserved; local processing only, no redistribution") -> dict:
    pdf_path = Path(pdf_path).resolve()
    sha = sha256_file(pdf_path)
    doc = pymupdf.open(pdf_path)
    ident = detect_identity(doc)
    if expected:
        for k, v in expected.items():
            if ident.get(k) != v:
                raise ValueError(f"edition identity mismatch on {k}: document says {ident.get(k)!r}, expected {v!r}")
    d = conn.execute(
        "INSERT INTO standards.documents (standard_id, title, issuer, licence_note) VALUES (%s,%s,'IRC',%s) "
        "ON CONFLICT (standard_id) DO UPDATE SET licence_note=EXCLUDED.licence_note RETURNING id",
        (ident["standard_id"], "Guidelines for the Design of Flexible Pavements" if ident["standard_id"] == "IRC:37" else ident["standard_id"], licence_note)).fetchone()
    ex = conn.execute("SELECT id FROM standards.editions WHERE revision_sha256=%s", (sha,)).fetchone()
    if ex:
        return {"edition_id": ex["id"], "new": False, **ident}
    ed = conn.execute(
        "INSERT INTO standards.editions (document_id, edition, revision_note, publication, source_url, revision_sha256, bytes, page_count, storage_uri, identity_verified_from) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (d["id"], ident["edition"], ident["revision_note"], ident["publication"], source_url, sha, pdf_path.stat().st_size, doc.page_count,
         str(pdf_path), "text layer of the first 12 pages (title/header)")).fetchone()
    clauses = parse_clauses(doc)
    n_chunks = 0
    for c in clauses:
        txt = c.text
        row = conn.execute(
            "INSERT INTO standards.clauses (edition_id, clause_no, parent_clause_no, depth, heading, heading_path, page, printed_page_label, text_sha256, has_table, has_formula, formula_text_layer_ok) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
            (ed["id"], c.no, c.parent, c.depth, c.heading, _heading_path(clauses, c), c.page, c.printed,
             hashlib.sha256(txt.encode()).hexdigest(), bool(c.tables), bool(c.equations),
             (all(c.equations.values()) if c.equations else None))).fetchone()
        parts = [("clause_text", f"{ident['edition']} cl. {c.no} {c.heading}\n{txt}")]
        for t in c.tables:
            parts.append(("clause_table", f"{ident['edition']} cl. {c.no} Table {t}\n{txt}"))
        for e, ok in c.equations.items():
            parts.append(("clause_formula", f"{ident['edition']} cl. {c.no} Equation {e} ({'text layer' if ok else 'NEEDS EXTRACTION: equation body not in text layer'})\n{txt}"))
        for kind, body in parts:
            for piece in _split(body):
                ch = conn.execute(
                    "INSERT INTO standards.chunks (clause_id, edition_id, chunk_type, text, page, chunker_version) VALUES (%s,%s,%s,%s,%s,%s) RETURNING id",
                    (row["id"], ed["id"], kind, piece, c.page, CHUNKER_VERSION)).fetchone()
                if embedder is not None:
                    embedder.store(conn, "standards.embeddings", ch["id"], piece)
                n_chunks += 1
    lineage_event(conn, None, "standard_ingested", "edition", ed["id"], [], {"sha256": sha, "clauses": len(clauses), "chunks": n_chunks, **ident})
    conn.commit()
    return {"edition_id": ed["id"], "new": True, "clauses": len(clauses), "chunks": n_chunks, "sha256": sha, **ident}


def _heading_path(clauses, c):
    by = {x.no: x for x in clauses}
    path, p = [], c.no
    while p:
        if p in by:
            path.insert(0, f"{p} {by[p].heading}".strip())
        p = p.rsplit(".", 1)[0] if "." in p else None
    return path


def _split(text: str, n: int = 1500):
    if len(text) <= n:
        return [text]
    head = text.split("\n", 1)[0]
    body = text[len(head):]
    return [head + "\n" + body[i:i + n] for i in range(0, len(body), n)]
