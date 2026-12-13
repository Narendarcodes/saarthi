"""Table locator (owner 13 Dec 2026): retrieval and the configured model say WHERE a table is; code reads every number.

A rule that compares a table across documents (XDOC-SCH-01 first) needs the page that holds the table. The
caption path (structures.py) finds it only when the caption is worded as expected. The locator instead

1. retrieves candidate pages of one document revision for the rule's described target: lexical ranking
   (Postgres full-text over the revision's evidence chunks, else BM25 over the PDF's own page text), plus the
   pgvector index when the revision has stored chunk vectors (neighbours of the best lexical pages by the stored
   EmbeddingGemma vectors; a query embedder is used only when HYPERION_EMBED_MODEL configures a real one),
   fused with reciprocal-rank fusion;
2. asks the model to choose the page, name the table as printed, name the header of the structure and total
   columns, and map each row label to a canonical type. The model is told never to state a number, and no
   number it returns is used;
3. validates the answer against the text layer: the page must be one of the candidates, every row label and
   header must be printed on that page or its continuation pages, every type must be one of the canonical
   names (else "other"). A failed check rejects the whole answer and the caller falls back to the caption.

Every count is then read from the PDF table by deterministic code (structures.py). The model never decides a
result and never supplies a value: its answer is provenance (located_by, model, retrieval hits).
"""
from __future__ import annotations

import json
import math
import os
import re
from collections import Counter

_TOK = re.compile(r"[a-z0-9]+")
_STOP = {"the", "of", "and", "a", "an", "to", "in", "on", "for", "as", "by", "is", "be", "shall", "are", "with", "at", "or", "this", "that"}
TEXT_CAP = 3500  # characters of each candidate page sent to the model


def ws(s) -> str:
    """Whitespace- and case-normalised text (a label printed over two lines still matches)."""
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def terms(q: str) -> list[str]:
    return [t for t in _TOK.findall(q.lower()) if t not in _STOP and len(t) > 1]


def available() -> tuple[bool, str | None]:
    """(True, None) when a model is configured and allowed: a local endpoint, or a remote one with BOTH the Admin
    setting llm.allowRemote and SAARTHI_ALLOW_REMOTE_LLM=1 (R5, same rule as dynreq / the workbench)."""
    from . import dynreq
    base, model = os.environ.get("HYPERION_LLM_BASE_URL"), os.environ.get("HYPERION_LLM_MODEL")
    if not (base and model):
        return False, "no model configured"
    if not dynreq._is_local(base) and not dynreq.remote_allowed():
        return False, "remote model not allowed (Admin llm.allowRemote and SAARTHI_ALLOW_REMOTE_LLM=1 are both needed)"
    return True, None


def default_llm():
    """The configured chat model (dynreq._llm: JSON mode, temperature 0), or None with the reason it is off."""
    ok, why = available()
    if not ok:
        return None, why
    from . import dynreq
    return dynreq._llm, None


def model_name() -> str | None:
    return os.environ.get("HYPERION_LLM_MODEL")


# ------------------------------------------------------------------ retrieval
def bm25(page_texts: list[str], query: str, k1: float = 1.5, b: float = 0.75) -> list[tuple[int, float]]:
    """[(page_index, score)] of pages that share a query term, best first."""
    q = set(terms(query))
    docs = [Counter(t for t in _TOK.findall((t or "").lower())) for t in page_texts]
    n = len(docs) or 1
    avg = sum(sum(d.values()) for d in docs) / n or 1.0
    df = {t: sum(1 for d in docs if t in d) for t in q}
    out = []
    for i, d in enumerate(docs):
        L = sum(d.values()) or 1
        s = sum(math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5)) * d[t] * (k1 + 1) / (d[t] + k1 * (1 - b + b * L / avg))
                for t in q if d.get(t))
        if s > 0:
            out.append((i, round(s, 4)))
    return sorted(out, key=lambda x: -x[1])


def _db_lexical(conn, revision_id, query: str, k: int) -> list[tuple[int, float]]:
    oq = " | ".join(dict.fromkeys(terms(query))) or "x"
    with conn.transaction():  # savepoint: a failed lookup never aborts the caller's transaction
        rows = conn.execute(
            "SELECT pdf_page_index AS p, max(ts_rank(tsv, to_tsquery('simple', %s))) AS s FROM core.evidence_chunks "
            "WHERE revision_id=%s AND is_active AND tsv @@ to_tsquery('simple', %s) GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT %s",
            (oq, revision_id, oq, k)).fetchall()
    return [(r["p"], round(float(r["s"]), 4)) for r in rows]


def _db_dense(conn, revision_id, seeds: list[int], query: str, k: int) -> tuple[list[tuple[int, float]], str | None]:
    """Pages nearest by stored vectors. With a real query embedder configured, the query itself is embedded;
    otherwise the stored vectors of the best lexical pages are the query (no model is loaded here)."""
    emb = None
    if os.environ.get("HYPERION_EMBED_MODEL"):
        try:
            from .embed import get_embedder
            emb = get_embedder()
        except Exception:
            emb = None
    with conn.transaction():
        if emb is not None and not getattr(emb, "is_mock", True):
            rows = conn.execute(
                "SELECT c.pdf_page_index AS p, max(1 - (x.embedding <=> %s::vector)) AS s FROM core.evidence_embeddings x "
                "JOIN core.evidence_chunks c ON c.id=x.chunk_id WHERE c.revision_id=%s AND c.is_active AND x.model_id=%s "
                "GROUP BY 1 ORDER BY 2 DESC LIMIT %s", (emb.literal(query), revision_id, emb.model_id, k)).fetchall()
            return [(r["p"], round(float(r["s"]), 4)) for r in rows], emb.model_id
        if not seeds:
            return [], None
        rows = conn.execute(
            "SELECT c.pdf_page_index AS p, max(1 - (x.embedding <=> s.embedding)) AS s, min(s.model_id) AS m "
            "FROM core.evidence_embeddings s JOIN core.evidence_chunks sc ON sc.id=s.chunk_id "
            "JOIN core.embedding_models em ON em.id=s.model_id AND NOT em.is_mock "
            "JOIN core.evidence_embeddings x ON x.model_id=s.model_id JOIN core.evidence_chunks c ON c.id=x.chunk_id "
            "WHERE sc.revision_id=%s AND sc.pdf_page_index = ANY(%s) AND sc.is_active AND c.revision_id=%s AND c.is_active "
            "GROUP BY 1 ORDER BY 2 DESC LIMIT %s", (revision_id, list(seeds), revision_id, k)).fetchall()
    return [(r["p"], round(float(r["s"]), 4)) for r in rows], (rows[0]["m"] if rows else None)


def retrieve(conn, revision_id, query: str, page_texts: list[str], k: int = 4) -> list[dict]:
    """Candidate pages for ``query`` in one revision: [{page (0-based), lexical, dense, via, fused}], best first."""
    lex, via, dense, dmodel = [], "bm25-pages", [], None
    if conn is not None and revision_id is not None:
        try:
            lex = _db_lexical(conn, revision_id, query, k * 3)
            via = "postgres-fts" if lex else via
        except Exception:
            lex = []
    if not lex:
        lex = bm25(page_texts, query)[:k * 3]
    if conn is not None and revision_id is not None:
        try:
            dense, dmodel = _db_dense(conn, revision_id, [p for p, _ in lex[:2]], query, k * 3)
        except Exception:
            dense = []
    fused: dict[int, dict] = {}
    for name, rows in (("lexical", lex), ("dense", dense)):
        for rank, (p, s) in enumerate(rows):
            if not (0 <= p < len(page_texts)):
                continue
            e = fused.setdefault(p, {"page": p, "lexical": None, "dense": None, "fused": 0.0})
            e[name] = s
            e["fused"] = round(e["fused"] + 1.0 / (60 + rank + 1), 6)
    out = sorted(fused.values(), key=lambda e: (-e["fused"], e["page"]))[:k]
    for e in out:
        e["via"] = via + (f"+pgvector({dmodel})" if e["dense"] is not None and dmodel else "")
    return out


# ------------------------------------------------------------------ model + validation
PROMPT = """You help an auditor find one table in a PDF document. You get candidate pages from the document's text layer,
each starting with [p.N]. Say WHERE the table is and what each of its rows means.
Never compute, add, copy or state any count, quantity or other number from the table: numbers are read by code.
Return JSON only:
{"found": true|false,
 "page": N (the [p.N] page where the table starts),
 "table_label": the table caption number or paragraph number exactly as printed (e.g. "Table 4-2", "5.3"), or null,
 "name_column": header text of the column that names each row, exactly as printed,
 "total_column": header text of the column that holds the total, exactly as printed,
 "rows": [{"label": the row name exactly as printed, "type": one of %(types)s, or "other"}]}
List every row of the table, including rows on the continuation page. If no candidate page holds the table, return {"found": false}."""


def ask(llm, describe: str, doc_label: str, page_texts: list[str], hits: list[dict], types: list[str]) -> dict:
    pages = []
    for h in sorted(hits, key=lambda h: h["page"]):
        p = h["page"]
        pages.append(f"[p.{p + 1}]\n{(page_texts[p] or '')[:TEXT_CAP]}")
        nxt = p + 1
        if nxt < len(page_texts) and all(x["page"] != nxt for x in hits):  # continuation context, not a choice
            pages.append(f"[p.{nxt + 1}] (continuation context)\n{(page_texts[nxt] or '')[:1500]}")
    msg = [{"role": "system", "content": PROMPT % {"types": json.dumps(types)}},
           {"role": "user", "content": f"Document: {doc_label}\nFind: {describe}\n\n" + "\n\n".join(pages)}]
    return json.loads(llm(msg))


def validate(ans: dict, page_texts: list[str], hits: list[dict], types: list[str], span: int = 3) -> tuple[dict | None, str | None]:
    """(location, None) or (None, reason). Checks the model's answer against the text layer only."""
    if not isinstance(ans, dict) or not ans.get("found"):
        return None, "model found no such table among the candidate pages"
    try:
        page = int(ans.get("page")) - 1
    except (TypeError, ValueError):
        return None, f"model gave no page number ({ans.get('page')!r})"
    if not (0 <= page < len(page_texts)):
        return None, f"p.{page + 1} does not exist (document has {len(page_texts)} pages)"
    if page not in {h["page"] for h in hits}:
        return None, f"p.{page + 1} was not one of the retrieved candidate pages"
    window = ws(" ".join(page_texts[page:page + span]))
    rows = [r for r in (ans.get("rows") or []) if isinstance(r, dict) and ws(r.get("label"))]
    if not rows:
        return None, "model named no rows"
    if not any(ws(r["label"]) in ws(page_texts[page]) for r in rows):
        return None, f"none of the row labels is printed on p.{page + 1}"
    missing = [r["label"] for r in rows if ws(r["label"]) not in window]
    if missing:
        return None, f"row labels not printed on p.{page + 1}-{page + span}: {', '.join(map(str, missing[:4]))}"
    canon = set(types)
    mapping = {ws(r["label"]): (r.get("type") if r.get("type") in canon else "other") for r in rows}
    label = ans.get("table_label")
    label = str(label).strip() if label and ws(label) in ws(page_texts[page]) else None
    hints = {k: str(ans[k]).strip() for k in ("name_column", "total_column") if ans.get(k) and ws(ans[k]) in window}
    return {"page": page, "table_label": label, "mapping": mapping, "hints": hints}, None


def locate(llm, describe: str, query: str, doc_label: str, page_texts: list[str], types: list[str], *,
           conn=None, revision_id=None, k: int = 4) -> dict:
    """Retrieve, ask, validate. Returns {location|None, reason, retrieval, model}; never raises for a model failure."""
    hits = retrieve(conn, revision_id, query, page_texts, k)
    out = {"location": None, "reason": None, "retrieval": [{**h, "page": h["page"] + 1} for h in hits], "model": model_name()}
    if not hits:
        out["reason"] = "retrieval found no candidate page"
        return out
    try:
        ans = ask(llm, describe, doc_label, page_texts, hits, types)
    except Exception as e:  # unreachable / bad JSON: the caller falls back to the caption
        out["reason"] = f"model call failed: {type(e).__name__}"
        return out
    out["location"], out["reason"] = validate(ans, page_texts, hits, types)
    return out
