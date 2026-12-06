"""A7/A10-min: two-corpus hybrid retrieval (Project Evidence, Standards).

Route: exact clause-id lookup when the query names a clause (e.g. "cl. 4.5.1.3", "IRC:37 4.6"),
else lexical (Postgres FTS, 'simple' config) + dense (pgvector cosine) fused with RRF (k=60).
Scope filters are mandatory: project for evidence, edition for standards (never mixes editions).
Abstains when nothing passes the floor. Every call is logged to validation.retrieval_runs.
Results are leads, not evidence: a finding cites facts/clauses, never a retrieval score.
"""
from __future__ import annotations

import json
import re
import time

_CLAUSE_Q = re.compile(r"(?:cl(?:ause)?\.?\s*|IRC\s*:?\s*\d+\s*(?:-\s*\d{4})?\s+)(\d{1,2}(?:\.\d{1,2}){1,4})", re.I)
ABBREV = {"msa": "million standard axles", "vdf": "vehicle damage factor", "ldf": "lateral distribution factor",
          "cvpd": "commercial vehicles per day", "cbr": "california bearing ratio", "ctb": "cement treated base"}


def normalise(q: str) -> str:
    q = re.sub(r"\s+", " ", q.strip())
    extra = [v for k, v in ABBREV.items() if re.search(rf"\b{k}\b", q, re.I)]
    return q + (" " + " ".join(extra) if extra else "")


def cite(document: str | None, pdf_page_index: int | None, printed: str | None) -> str | None:
    """Human citation: 'Doc.pdf, p. 156 (printed 85)'. Physical page is 1-based; printed shown only when it differs."""
    if document is None or pdf_page_index is None:
        return None
    page = int(pdf_page_index) + 1
    return f"{document}, p. {page}" + (f" (printed {printed})" if printed and str(printed) != str(page) else "")


def search(conn, corpus: str, query: str, *, project_id: str | None = None, edition: str | None = None,
           embedder=None, top_k: int = 5, floor: float = 0.0) -> dict:
    if corpus == "evidence" and not project_id:
        raise ValueError("evidence search needs project_id (scope filter)")
    if corpus == "standards" and not edition:
        raise ValueError("standards search needs an edition (editions are never mixed)")
    t0 = time.time()
    nq = normalise(query)
    m = _CLAUSE_Q.search(query)
    results, route = [], "hybrid"
    if corpus == "standards" and m:
        route = "exact_clause"
        rows = conn.execute(
            "SELECT ch.id, ch.text, ch.page, c.clause_no, ch.chunk_type FROM standards.chunks ch JOIN standards.clauses c ON c.id=ch.clause_id "
            "JOIN standards.editions e ON e.id=ch.edition_id WHERE e.edition=%s AND c.clause_no=%s AND ch.is_active ORDER BY ch.chunk_type",
            (edition, m.group(1))).fetchall()
        results = [{"chunk_id": str(r["id"]), "clause_no": r["clause_no"], "page": r["page"], "chunk_type": r["chunk_type"],
                    "lexical": None, "dense": None, "fused": 1.0, "text": r["text"][:400]} for r in rows]
    else:
        if corpus == "standards":
            base = ("FROM standards.chunks ch JOIN standards.clauses c ON c.id=ch.clause_id JOIN standards.editions e ON e.id=ch.edition_id "
                    "WHERE e.edition=%(scope)s AND ch.is_active")
            cols, emb = ("ch.id, ch.text, ch.page, c.clause_no, ch.chunk_type, e.edition AS document, NULL::text AS printed_page",
                         "standards.embeddings")
        else:
            base = ("FROM core.evidence_chunks ch JOIN core.document_revisions r ON r.id=ch.revision_id "
                    "JOIN core.source_documents d ON d.id=r.source_document_id "
                    "LEFT JOIN core.page_classifications pc ON pc.revision_id=ch.revision_id AND pc.pdf_page_index=ch.pdf_page_index "
                    "WHERE ch.project_id=%(scope)s AND ch.is_active AND r.superseded_by IS NULL")
            cols, emb = ("ch.id, ch.text, ch.pdf_page_index AS page, NULL AS clause_no, ch.chunk_type, d.filename AS document, "
                         "pc.printed_page_label AS printed_page, ch.revision_id"), "core.evidence_embeddings"
        p = {"scope": project_id if corpus == "evidence" else edition, "q": nq, "k": top_k * 4}
        lex = conn.execute(f"SELECT {cols}, ts_rank(ch.tsv, plainto_tsquery('simple', %(q)s)) AS s {base} "
                           f"AND ch.tsv @@ plainto_tsquery('simple', %(q)s) ORDER BY s DESC LIMIT %(k)s", p).fetchall()
        if not lex:  # OR-fallback: any term matches
            terms = " | ".join(re.findall(r"[a-z0-9]+", nq.lower())[:24]) or "x"
            p["oq"] = terms
            lex = conn.execute(f"SELECT {cols}, ts_rank(ch.tsv, to_tsquery('simple', %(oq)s)) AS s {base} "
                               f"AND ch.tsv @@ to_tsquery('simple', %(oq)s) ORDER BY s DESC LIMIT %(k)s", p).fetchall()
        dense = []
        if embedder is not None:
            p["v"] = embedder.literal(nq)
            p["mid"] = embedder.model_id
            dense = conn.execute(f"SELECT {cols}, 1 - (x.embedding <=> %(v)s::vector) AS s {base.replace('WHERE', f'JOIN {emb} x ON x.chunk_id=ch.id AND x.model_id=%(mid)s WHERE', 1)} "
                                 f"ORDER BY x.embedding <=> %(v)s::vector LIMIT %(k)s", p).fetchall()
        fused: dict = {}
        for name, rows in (("lexical", lex), ("dense", dense)):
            for rank, r in enumerate(rows):
                e = fused.setdefault(str(r["id"]), {"chunk_id": str(r["id"]), "clause_no": r["clause_no"], "page": r["page"],
                                                    "chunk_type": r["chunk_type"], "document": r["document"], "printed_page": r["printed_page"],
                                                    "lexical": None, "dense": None, "fused": 0.0, "text": r["text"][:400]})
                if corpus == "evidence":
                    e["revision_id"] = str(r["revision_id"])
                    e["cite"] = cite(r["document"], r["page"], r["printed_page"])
                e[name] = float(r["s"])
                e["fused"] += 1.0 / (60 + rank + 1)
        results = sorted(fused.values(), key=lambda e: -e["fused"])
        # dense-only rows must clear the embedder's own floor (cosine scales differ per model; real models
        # score unrelated text far above the mock's 0.15, so a fixed floor never abstains)
        dfloor = max(floor, getattr(embedder, "dense_floor", 0.15))
        results = [r for r in results if r["lexical"] is not None or (r["dense"] or 0) > dfloor][:top_k]
        # A13: with a real embedder, lexical hits alone are not "sourced" (the OR-fallback matches stop-words
        # like "the"/"of" on any off-topic question): abstain unless some row's dense similarity clears the floor.
        if embedder is not None and not getattr(embedder, "is_mock", False) \
                and not any((r["dense"] or 0) > dfloor for r in results):
            results = []
    abstained = not results
    run = conn.execute(
        "INSERT INTO validation.retrieval_runs (project_id, corpus, route, query, normalised_query, filters, model_ids, top_k, results, abstained, latency_ms) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
        (project_id, corpus, route, query, nq, json.dumps({"project_id": project_id, "edition": edition}),
         [embedder.model_id] if embedder else [], top_k, json.dumps([{k: v for k, v in r.items() if k != "text"} for r in results]),
         abstained, json.dumps({"total": round((time.time() - t0) * 1000, 1)}))).fetchone()
    return {"retrieval_run_id": run["id"], "route": route, "abstained": abstained, "results": results,
            "mock_embeddings": bool(embedder is not None and getattr(embedder, "is_mock", False)),
            "message": "No source found in the selected corpus." if abstained else None}
