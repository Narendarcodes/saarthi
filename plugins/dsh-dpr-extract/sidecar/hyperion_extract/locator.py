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

import hashlib
import json
import math
import os
import re
import time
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


def _fence(s: str) -> str:
    """The JSON object inside a model reply (code fences / prose around it removed)."""
    s = str(s or "").strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s)
    i, j = s.find("{"), s.rfind("}")
    return s[i:j + 1] if i >= 0 and j > i else s


def coerce(raw) -> tuple[dict | None, str | None]:
    """Strict schema with repair-or-reject (hardening c): (answer, None) or (None, reason).
    Repairs only shape, never content: code fences, "p.32"/"32" page strings, rows given as plain strings,
    a page given without "found". Anything else that is not the schema is rejected."""
    try:
        ans = raw if isinstance(raw, dict) else json.loads(_fence(raw))
    except (TypeError, ValueError):
        return None, "model reply is not JSON"
    if not isinstance(ans, dict):
        return None, "model reply is not a JSON object"
    out = dict(ans)
    pg = out.get("page")
    if isinstance(pg, str):
        m = re.fullmatch(r"\s*(?:p(?:age)?\.?\s*)?(\d+)\s*", pg, re.I)
        out["page"] = int(m.group(1)) if m else pg
    if "found" not in out and out.get("page") is not None:
        out["found"] = True
    rows = out.get("rows")
    if rows is not None:
        if not isinstance(rows, list):
            return None, "rows is not a list"
        out["rows"] = [{"label": r} if isinstance(r, str) else r for r in rows]
        if any(not isinstance(r, dict) for r in out["rows"]):
            return None, "a row is neither an object nor a string"
    for k in ("table_label", "name_column", "total_column"):
        if out.get(k) is not None and not isinstance(out[k], (str, int, float)):
            out[k] = None
    return out, None


def ask(llm, describe: str, doc_label: str, page_texts: list[str], hits: list[dict], types: list[str],
        feedback: str | None = None) -> tuple[object, str]:
    """(raw model reply, prompt hash). ``feedback``: why the previous answer was rejected (hardening a)."""
    pages = []
    for h in sorted(hits, key=lambda h: h["page"]):
        p = h["page"]
        pages.append(f"[p.{p + 1}]\n{(page_texts[p] or '')[:TEXT_CAP]}")
        nxt = p + 1
        if nxt < len(page_texts) and all(x["page"] != nxt for x in hits):  # continuation context, not a choice
            pages.append(f"[p.{nxt + 1}] (continuation context)\n{(page_texts[nxt] or '')[:1500]}")
    user = f"Document: {doc_label}\nFind: {describe}\n\n" + "\n\n".join(pages)
    if feedback:
        user += f"\n\nYour previous answer was rejected: {feedback}. Choose again only among the pages above, or return {{\"found\": false}}."
    msg = [{"role": "system", "content": PROMPT % {"types": json.dumps(types)}}, {"role": "user", "content": user}]
    h = hashlib.sha256(json.dumps(msg, sort_keys=True).encode()).hexdigest()[:16]
    return llm(msg), h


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


def _fit(page_texts: list[str], p: int, avoid: list[str], expect: list[str], span: int = 2) -> tuple[int, int]:
    """(avoid terms printed on p, expected terms printed on p..p+span-1): the deterministic disambiguators."""
    here, win = ws(page_texts[p]), ws(" ".join(page_texts[p:p + span]))
    return sum(1 for a in avoid if ws(a) in here), sum(1 for e in expect if ws(e) in win)


def disambiguate(loc: dict, page_texts: list[str], hits: list[dict], avoid: list[str], expect: list[str],
                 span: int = 3) -> tuple[dict | None, str | None, list[int]]:
    """Self-consistency (hardening b). Other candidate pages that also print every row label the model named are
    rivals. The page that prints no 'avoid' phrase (e.g. "project at a glance") and the most 'expect' phrases
    (e.g. the treatment columns) wins; the model's page is kept only if no rival beats it. A tie between pages
    that both fit is ambiguous: no location, and both pages are reported instead of guessing.
    Returns (location|None, reason|None, rival pages 0-based)."""
    p0 = loc["page"]
    labels = list(loc["mapping"])
    if not (avoid or expect):
        return loc, None, []
    # a rival holds the table by itself: every named row label printed on its own page, and it is not one of the
    # chosen page's continuation pages (live eval 13 Dec 2026: Schedule B p.43 only "held" the rows through p.44)
    rivals = [h["page"] for h in hits if not (p0 - span < h["page"] < p0 + span) and labels
              and all(l in ws(page_texts[h["page"]]) for l in labels)]
    a0, e0 = _fit(page_texts, p0, avoid, expect)
    if a0 and not rivals:
        return None, f"p.{p0 + 1} prints a phrase the target excludes ({', '.join(a for a in avoid if ws(a) in ws(page_texts[p0]))})", []
    score = lambda p: (-_fit(page_texts, p, avoid, expect)[0], _fit(page_texts, p, avoid, expect)[1])
    best = max([p0] + rivals, key=score)
    if score(best) > score(p0):
        return None, f"p.{p0 + 1} fits the description less well than p.{best + 1} (excluded phrase or fewer expected columns)", rivals
    ties = [p for p in rivals if score(p) == score(p0)]
    if ties and (avoid or expect):
        return None, "ambiguous: pp." + ", ".join(str(p + 1) for p in [p0] + ties) + " both hold the rows and fit the description equally", [p0] + ties
    return loc, None, rivals


def audit(entry: dict) -> None:
    """Append one locate attempt to the audit log (hardening e): HYPERION_LOCATOR_LOG, else
    ~/.hyperion/locator-audit.jsonl. No page text and no numbers are written, only pages, hashes and reasons."""
    path = os.environ.get("HYPERION_LOCATOR_LOG") or os.path.join(os.path.expanduser("~"), ".hyperion", "locator-audit.jsonl")
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **entry}, default=str) + "\n")
    except OSError:
        pass


def locate(llm, describe: str, query: str, doc_label: str, page_texts: list[str], types: list[str], *,
           conn=None, revision_id=None, k: int = 4, avoid: list[str] | None = None, expect: list[str] | None = None,
           retries: int = 1, target: str = "") -> dict:
    """Retrieve, ask, coerce, validate, disambiguate; one retry with the rejection fed back and the rejected
    page excluded. Returns {location|None, reason, retrieval, model, attempts, ambiguous}; never raises for a
    model failure."""
    avoid, expect = list(avoid or []), list(expect or [])
    hits = retrieve(conn, revision_id, query, page_texts, k)
    out = {"location": None, "reason": None, "retrieval": [{**h, "page": h["page"] + 1} for h in hits], "model": model_name(),
           "attempts": [], "ambiguous": None}
    if not hits:
        out["reason"] = "retrieval found no candidate page"
        audit({"target": target, "doc": doc_label, "candidates": [], "accepted": False, "reason": out["reason"]})
        return out
    excluded: set[int] = set()
    feedback = None
    for n in range(1 + max(0, retries)):
        cand = [h for h in hits if h["page"] not in excluded]
        if not cand:
            out["reason"] = (out["reason"] or "") + "; no candidate page left after exclusions"
            break
        att = {"n": n + 1, "candidates": [h["page"] + 1 for h in cand], "prompt_hash": None, "page": None}
        try:
            raw, att["prompt_hash"] = ask(llm, describe, doc_label, page_texts, cand, types, feedback)
        except Exception as e:  # unreachable model: no retry, the caller falls back
            att.update(accepted=False, reason=f"model call failed: {type(e).__name__}")
            out["attempts"].append(att)
            audit({"target": target, "doc": doc_label, **att})
            out["reason"] = att["reason"]
            break
        ans, why = coerce(raw)
        loc = None
        if ans is not None:
            try:
                att["page"] = int(ans.get("page"))
            except (TypeError, ValueError):
                pass
            loc, why = validate(ans, page_texts, cand, types)
            if loc is not None:
                loc, why, rivals = disambiguate(loc, page_texts, cand, avoid, expect)
                if why and why.startswith("ambiguous"):
                    out["ambiguous"] = [p + 1 for p in rivals]
        att.update(accepted=loc is not None, reason=why)
        out["attempts"].append(att)
        audit({"target": target, "doc": doc_label, **att})
        out["location"] = loc
        out["reason"] = why if n == 0 or why is None else f"{out['reason']}; retry: {why}"
        if loc is not None or out["ambiguous"] or (ans is not None and not ans.get("found")):
            break  # accepted, ambiguous (never guessed), or the model says the table is not there
        if att["page"] is not None:
            excluded.add(att["page"] - 1)
        feedback = why + (f"; p.{att['page']} is excluded" if att["page"] else "")
    return out


# ------------------------------------------------------------------ workbook sheets (BOQ)
SHEET_PROMPT = """You help an auditor find one sheet in an Excel workbook. You get each sheet's name and its first rows
(cells separated by " | ", each row starting with its row number). Say WHERE the data is: which sheet, which row is
the header row, and which header names each wanted column. Never compute or state any number from the cells.
Return JSON only: {"found": true|false, "sheet": exact sheet name, "header_row": N,
 "columns": {%(keys)s}} where each value is the header text exactly as printed in the header row.
If no sheet holds the data, return {"found": false}."""


def sheet_preview(book, rows: int = 12, cols: int = 12) -> dict[str, list[str]]:
    """{sheet: ["r: a | b | c", ...]} from the cached values of the first rows (what the model sees)."""
    out = {}
    for name in book.sheets:
        w = book.v[name]
        lines = []
        for r in range(1, min(w.max_row or 0, rows) + 1):
            cells = [str(w.cell(r, c).value).strip() if w.cell(r, c).value is not None else "" for c in range(1, min(w.max_column or 0, cols) + 1)]
            if any(cells):
                lines.append(f"{r}: " + " | ".join(cells))
        out[name] = lines
    return out


def locate_sheet(llm, describe: str, columns: dict[str, str], book, *, check=None, retries: int = 1, target: str = "") -> dict:
    """The model names sheet, header row and the header of each wanted column (``columns``: {key: meaning});
    code validates: the sheet exists, the header row is within the previewed rows, every header text is printed in
    that row (gives the column index), and ``check(sheet, header_row, cols)`` (deterministic content sanity, e.g.
    chainages in metres) returns None. Values are then read by code. Returns {location|None, reason, attempts, model}."""
    prev = sheet_preview(book)
    out = {"location": None, "reason": None, "attempts": [], "model": model_name()}
    excluded: set[str] = set()
    feedback = None
    for n in range(1 + max(0, retries)):
        names = [s for s in book.sheets if s not in excluded]
        body = "\n\n".join(f"[sheet] {s}\n" + "\n".join(prev[s]) for s in names)
        user = f"Find: {describe}\nWanted columns: {json.dumps(columns)}\n\n{body}"
        if feedback:
            user += f"\n\nYour previous answer was rejected: {feedback}. Choose again, or return {{\"found\": false}}."
        msg = [{"role": "system", "content": SHEET_PROMPT % {"keys": ", ".join(f'"{k}": header text' for k in columns)}},
               {"role": "user", "content": user[:24000]}]
        att = {"n": n + 1, "candidates": names, "prompt_hash": hashlib.sha256(json.dumps(msg, sort_keys=True).encode()).hexdigest()[:16], "sheet": None}
        try:
            ans, why = coerce(llm(msg))
        except Exception as e:
            att.update(accepted=False, reason=f"model call failed: {type(e).__name__}")
            out["attempts"].append(att); audit({"target": target, **att}); out["reason"] = att["reason"]
            break
        loc = None
        if ans is not None:
            if not ans.get("found"):
                why = "model found no such sheet"
            elif ans.get("sheet") not in names:
                why = f"sheet {ans.get('sheet')!r} is not in the workbook"
            else:
                att["sheet"] = sh = ans["sheet"]
                try:
                    hr = int(ans.get("header_row"))
                except (TypeError, ValueError):
                    hr = None
                cols_ans = ans.get("columns") if isinstance(ans.get("columns"), dict) else {}
                w = book.v[sh]
                if hr is None or not (1 <= hr <= 12):
                    why = f"header row {ans.get('header_row')!r} is not one of the first 12 rows"
                else:
                    cells = {c: ws(w.cell(hr, c).value) for c in range(1, min(w.max_column or 0, 40) + 1)}
                    found, missing = {}, []
                    for k in columns:
                        h = ws(cols_ans.get(k))
                        c = next((c for c, v in cells.items() if h and v == h), None) or next((c for c, v in cells.items() if h and v and h in v), None)
                        (found.__setitem__(k, c) if c else missing.append(k))
                    if missing:
                        why = f"header for {', '.join(missing)} not printed in row {hr} of {sh!r}"
                    else:
                        why = check(sh, hr, found) if check else None
                        if why is None:
                            loc = {"sheet": sh, "header_row": hr, "cols": found}
        att.update(accepted=loc is not None, reason=why)
        out["attempts"].append(att)
        audit({"target": target, **att})
        out["location"] = loc
        out["reason"] = why if n == 0 or why is None else f"{out['reason']}; retry: {why}"
        if loc is not None or (ans is not None and not ans.get("found")):
            break
        if att["sheet"]:
            excluded.add(att["sheet"])
        feedback = why
    return out
