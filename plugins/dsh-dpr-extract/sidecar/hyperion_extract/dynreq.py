"""Dynamic requirements (owner decision 10 Dec 2026 03:03 IST).

A clause is not hand-coded. It becomes one or more *requirements*: small JSON specs with a kind
(limit / lookup / conditional / formula / judgement / reference / explanatory), a strength
(shall / should / may), the verbatim IRC sentence, a plain-language line for the confirm card,
and the parameter, condition, value, table or formula to apply.

Who does what:
  * The language model DRAFTS specs from the clause text (draft_clause) and READS DPR values with a
    quote and page (extract_value). It never decides pass or fail.
  * Code VERIFIES every draft: the verbatim sentence must occur in the stored clause text, and
    expressions may use only arithmetic, comparisons and named inputs (no calls, no attributes).
    A DPR value is kept only when its quote occurs on the page it claims.
  * Code EVALUATES (evaluate): plain arithmetic and comparisons on cited values.
  * An expert confirms each spec once per edition; until then results are labelled "draft rule".
"""
from __future__ import annotations

import ast
import json
import math
import os
import re
import urllib.request
from pathlib import Path

KINDS = {"limit", "lookup", "conditional", "formula", "judgement", "reference", "explanatory"}
STRENGTHS = {"shall", "should", "may", "recommended", "none"}
OPS = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, "==": lambda a, b: math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9),
       ">": lambda a, b: a > b, "<": lambda a, b: a < b}
REQ_DIR = Path(__file__).resolve().parents[2] / "schemas" / "requirements"


def _ws(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip().lower()


# ---------- safe expressions ----------
_ALLOWED = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Compare, ast.BoolOp, ast.Name, ast.Load, ast.Constant,
            ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.USub, ast.UAdd, ast.And, ast.Or, ast.Not,
            ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Tuple, ast.List)


def check_expr(expr: str) -> list[str]:
    """Names used by an expression; raises ValueError on anything but arithmetic/comparison."""
    tree = ast.parse(expr, mode="eval")
    names = []
    for node in ast.walk(tree):
        if not isinstance(node, _ALLOWED):
            raise ValueError(f"not allowed in a rule expression: {type(node).__name__}")
        if isinstance(node, ast.Name):
            names.append(node.id)
    return names


def eval_expr(expr: str, env: dict):
    check_expr(expr)
    return eval(compile(ast.parse(expr, mode="eval"), "<rule>", "eval"), {"__builtins__": {}}, dict(env))  # noqa: S307 (whitelisted AST)


# ---------- spec validation ----------
def validate_spec(spec: dict, clause_text: str) -> list[str]:
    """Problems with a drafted spec. Empty list = accepted as a draft (still needs the expert)."""
    p = []
    if spec.get("kind") not in KINDS: p.append(f"unknown kind {spec.get('kind')!r}")
    if spec.get("strength") not in STRENGTHS: p.append(f"unknown strength {spec.get('strength')!r}")
    v = spec.get("verbatim") or ""
    if not v or _ws(v) not in _ws(clause_text): p.append("verbatim sentence not found in the clause text")
    k = spec.get("kind")
    try:
        for key in ("applies_if", "formula"):
            if spec.get(key): check_expr(spec[key])
        for b in spec.get("branches") or []:
            check_expr(b["when"])
    except (ValueError, SyntaxError, KeyError) as e:
        p.append(f"unsafe or invalid expression: {e}")
    if k == "limit" and not (spec.get("parameter") and spec.get("op") in OPS and isinstance(spec.get("value"), (int, float))):
        p.append("limit needs parameter, op and numeric value")
    if k == "lookup" and not (spec.get("parameter") and spec.get("select_by") and isinstance(spec.get("table"), dict) and spec["table"]):
        p.append("lookup needs parameter, select_by and table")
    if k == "conditional" and not (spec.get("parameter") and spec.get("branches")):
        p.append("conditional needs parameter and branches")
    if k == "formula" and not (spec.get("formula") and spec.get("target")):
        p.append("formula needs formula and target (formula body missing in the text layer: expert must enter it)")
    return p


# ---------- evaluation ----------
def _facts_for(pattern: str, facts: dict) -> dict:
    if pattern.endswith(".*"):
        pre = pattern[:-1]
        return {k: v for k, v in facts.items() if k.startswith(pre)}
    return {pattern: facts[pattern]} if pattern in facts else {}


def evaluate(spec: dict, facts: dict, project: dict) -> dict:
    """Deterministic result for one spec. facts: key -> {value, page, doc, quote}. project: name -> value."""
    out = {"req_id": spec["req_id"], "clause_no": spec["clause_no"], "kind": spec["kind"], "strength": spec["strength"],
           "plain": spec.get("plain", ""), "verbatim": spec.get("verbatim", ""), "status": spec.get("status", "draft"), "checks": []}
    if spec["kind"] == "explanatory":
        out["state"] = "Not a rule"; return out
    if spec.get("applies_if"):
        missing = [n for n in check_expr(spec["applies_if"]) if n not in project]
        if missing:
            out["state"] = "Needs value"; out["needs"] = missing; return out
        if not eval_expr(spec["applies_if"], project):
            out["state"] = "Not applicable"; return out
    k = spec["kind"]
    if k == "judgement":
        out["state"] = "Needs officer"; out["needs"] = [spec.get("officer_prompt") or spec.get("plain")]; return out
    if k == "reference":
        have = set(project.get("_kb_standards", []))
        miss = [c for c in spec.get("cites", []) if c not in have]
        out["state"] = "Missing standard" if miss else "Passed"; out["needs"] = miss; return out
    if k in ("limit", "lookup", "conditional"):
        if k == "lookup":
            key = project.get(spec["select_by"])
            if key is None:
                out["state"] = "Needs value"; out["needs"] = [spec["select_by"]]; return out
            if key not in spec["table"]:
                out["state"] = "Not applicable"; out["note"] = f"{spec['select_by']}={key} not in the clause table"; return out
            op, val = "==", spec["table"][key]
        elif k == "conditional":
            env = dict(project)
            br = next((b for b in spec["branches"] if all(n in env for n in check_expr(b["when"])) and eval_expr(b["when"], env)), None)
            if br is None:
                out["state"] = "Needs value"; out["needs"] = sorted({n for b in spec["branches"] for n in check_expr(b["when"]) if n not in env}) or ["no branch matched"]; return out
            op, val = br["op"], br["value"]; out["branch"] = br["when"]
        else:
            op, val = spec["op"], spec["value"]
        hits = _facts_for(spec["parameter"], facts)
        if not hits:
            out["state"] = "Needs value"; out["needs"] = [spec["parameter"]]; return out
        for fk, f in sorted(hits.items()):
            ok = OPS[op](float(f["value"]), float(val))
            out["checks"].append({"fact": fk, "dpr": f["value"], "op": op, "irc": val, "ok": ok, "page": f.get("page"), "doc": f.get("doc"), "quote": f.get("quote")})
    elif k == "formula":
        env, used = {}, {}
        for name, key in (spec.get("inputs") or {}).items():
            f = facts.get(key) if isinstance(key, str) else None
            if f is None and isinstance(key, str) and key in project: f = {"value": project[key]}
            if f is None:
                out["state"] = "Needs value"; out.setdefault("needs", []).append(key); continue
            env[name] = float(f["value"]) * float(spec.get("scale", {}).get(name, 1)); used[name] = f
        if out.get("state"): return out
        got = eval_expr(spec["formula"], env)
        tgt = facts.get(spec["target"])
        if tgt is None:
            out["state"] = "Needs value"; out["needs"] = [spec["target"]]; out["computed"] = got; return out
        tol = float(spec.get("tolerance_rel", 0.01))
        ok = math.isclose(got, float(tgt["value"]), rel_tol=tol)
        out["checks"].append({"fact": spec["target"], "dpr": tgt["value"], "op": f"≈ (±{tol:.0%})", "irc": round(got, 4), "ok": ok,
                              "page": tgt.get("page"), "doc": tgt.get("doc"), "quote": tgt.get("quote"),
                              "inputs": {n: {"value": u["value"], "page": u.get("page")} for n, u in used.items()}})
    out["state"] = "Passed" if all(c["ok"] for c in out["checks"]) else ("Failed" if spec["strength"] == "shall" else "Deviation")
    return out


# ---------- LLM (dev: Mistral via OpenAI-compatible API; never decides pass/fail) ----------
def _is_local(url: str) -> bool:
    """#27, same rule as llm-providers.mjs isLocal: exact localhost, loopback, RFC 1918, IPv6 ULA/link-local."""
    import ipaddress
    from urllib.parse import urlsplit
    try:
        h = (urlsplit(url).hostname or "").lower()
    except ValueError:
        return False
    if h in ("localhost", "::1"):
        return True
    try:
        ip = ipaddress.ip_address(h)
    except ValueError:
        return False
    nets = ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16") if ip.version == 4 else ("::1/128", "fc00::/7", "fe80::/10")
    return any(ip in ipaddress.ip_network(n) for n in nets)


def _settings_file() -> Path:
    """Same file as the workbench settings service (settings.mjs settingsFile): HYPERION_SETTINGS_FILE, else ~/.saarthi-settings.json."""
    return Path(os.environ.get("HYPERION_SETTINGS_FILE") or Path.home() / ".saarthi-settings.json")


def _admin_allows_remote() -> bool:
    """The Admin half of the remote-LLM opt-in: llm.allowRemote in the workbench settings document
    ({"llm": {"revision": n, "user": {"allowRemote": true}}}). Missing or unreadable file = not allowed."""
    try:
        doc = json.loads(_settings_file().read_text())
        return (doc.get("llm") or {}).get("user", {}).get("allowRemote") is True
    except (OSError, ValueError, AttributeError):
        return False


def remote_allowed() -> bool:
    """R5 (owner 13 Dec 2026): same rule as the workbench (llm-providers.mjs remoteAllowed): BOTH the Admin setting
    "Allow models outside this network" (llm.allowRemote) AND SAARTHI_ALLOW_REMOTE_LLM=1."""
    return _admin_allows_remote() and os.environ.get("SAARTHI_ALLOW_REMOTE_LLM") == "1"


def _llm(messages: list[dict]) -> str:
    base, model, key = os.environ.get("HYPERION_LLM_BASE_URL"), os.environ.get("HYPERION_LLM_MODEL"), os.environ.get("HYPERION_LLM_API_KEY", "")
    if not (base and model):
        raise RuntimeError("no LLM configured (HYPERION_LLM_BASE_URL / HYPERION_LLM_MODEL)")
    if not _is_local(base) and not remote_allowed():
        raise RuntimeError(f"REMOTE_LLM_BLOCKED: {base} is not a local model; set llm.allowRemote (Admin) and SAARTHI_ALLOW_REMOTE_LLM=1 to allow it")
    headers = {"content-type": "application/json"}
    if key:
        headers["authorization"] = f"Bearer {key}"
    req = urllib.request.Request(base.rstrip("/") + "/chat/completions", method="POST",
                                 data=json.dumps({"model": model, "messages": messages, "temperature": 0, "response_format": {"type": "json_object"}}).encode(),
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)["choices"][0]["message"]["content"]


DRAFT_PROMPT = """You turn one clause of an Indian Roads Congress code into machine-checkable requirements.
Return JSON {"requirements": [...]} . One clause may give several requirements, or one "explanatory" item if it states no requirement.
Each requirement:
- kind: limit | lookup | conditional | formula | judgement | reference | explanatory
- strength: shall | should | may | recommended | none  (use the clause's own modal verb)
- verbatim: ONE sentence copied EXACTLY from the clause text (character for character) that this requirement rests on
- plain: one short line for an engineer, starting "Check that ..."
- applies_to: plain words for where it applies
- applies_if: optional Python-style boolean over project variables (road_category in ('NH','SH','Urban'), carriageway, design_msa, pavement_type, has_traffic_data); omit if it always applies
- parameter: DPR value key from this list when relevant: %(params)s
- limit: op (>=,<=,==,>,<) and value (number, in the clause's units: per cent as 5 not 0.05)
- lookup: select_by (a project variable) and table {key: value}; use carriageway keys %(carriageways)s
- conditional: branches [{"when": expr, "op": op, "value": number}] in the clause's order
- formula: formula (Python arithmetic over short names), inputs {name: DPR key}, target (DPR key). If the equation body is missing from the text, do NOT invent it: use kind "formula" with formula null and say so in plain.
- judgement: officer_prompt (what the officer must decide)
- reference: cites [codes mentioned]
Use only arithmetic, comparisons, and, or, not, in. Never use function calls."""

PARAMS = ["pavement.growth.<class> (per cent)", "pavement.design_period (years)", "pavement.design_msa", "pavement.ldf",
          "pavement.vdf.<class>", "pavement.cvpd.<class>", "pavement.cbr (per cent)"]
CARRIAGEWAYS = ["single_lane", "intermediate", "two_lane_two_way", "four_lane_single", "dual_two_lane", "dual_three_lane", "dual_four_lane"]


def draft_clause(edition: str, clause_no: str, clause_text: str) -> list[dict]:
    msg = [{"role": "system", "content": DRAFT_PROMPT % {"params": ", ".join(PARAMS), "carriageways": ", ".join(CARRIAGEWAYS)}},
           {"role": "user", "content": f"{edition} clause {clause_no}:\n{clause_text}"}]
    reqs = json.loads(_llm(msg)).get("requirements", [])
    out = []
    for i, r in enumerate(reqs):
        r.update({"req_id": f"{edition}/{clause_no}/{chr(97 + i)}", "edition": edition, "clause_no": clause_no, "status": "draft", "drafted_by": os.environ.get("HYPERION_LLM_MODEL")})
        r["problems"] = validate_spec(r, clause_text)
        out.append(r)
    return out


EXTRACT_PROMPT = """You read pages of a highway Detailed Project Report and find one value.
Return JSON {"found": true|false, "value": number, "unit": "...", "page": <page number as given in the [p.N] marker>, "quote": "<the exact words from that page that state the value, max 25 words, copied exactly>"}.
If several values exist (per vehicle class), return the one asked for only. If absent, found=false."""


def extract_value(conn, project: str, key: str, ask: str, keywords: list[str], doc_like: str = "%Pavement%") -> dict | None:
    """LLM reads candidate pages; code keeps the value only if the quote occurs on the page it names."""
    like = " OR ".join(["c.text ILIKE %s"] * len(keywords))
    rows = conn.execute(
        f"SELECT c.revision_id, c.pdf_page_index AS p, string_agg(c.text, ' ' ORDER BY c.char_start) AS t, max(s.filename) AS doc "
        f"FROM core.evidence_chunks c JOIN core.document_revisions r ON r.id=c.revision_id JOIN core.source_documents s ON s.id=r.source_document_id "
        f"JOIN core.projects pr ON pr.id=c.project_id WHERE c.is_active AND pr.id=%s AND s.filename ILIKE %s AND ({like}) "
        f"GROUP BY 1,2 ORDER BY count(*) DESC, 2 LIMIT 4", (project, doc_like, *[f"%{k}%" for k in keywords])).fetchall()
    if not rows:
        return None
    pages = "\n\n".join(f"[p.{r['p'] + 1}]\n{r['t'][:3500]}" for r in rows)
    ans = json.loads(_llm([{"role": "system", "content": EXTRACT_PROMPT}, {"role": "user", "content": f"Find: {ask}\n\n{pages}"}]))
    if not ans.get("found"):
        return None
    page = int(ans.get("page") or 0)
    src = next((r for r in rows if r["p"] + 1 == page), None)
    if not src or _ws(ans.get("quote", ""))[:200] not in _ws(src["t"]):
        return {"rejected": True, "reason": "quote not found on the cited page", "llm": ans}
    return {"value": float(ans["value"]), "unit": ans.get("unit"), "page": page, "doc": src["doc"], "doc_id": str(src["revision_id"]), "quote": ans["quote"], "by": "llm+quote-verified"}


def facts_from_db(conn, project: str) -> dict:
    rows = conn.execute("SELECT f.parameter_code AS k, f.normalized_value AS v, f.pdf_page_index AS p, s.filename AS doc, f.revision_id "
                        "FROM core.fact_current f JOIN core.document_revisions r ON r.id=f.revision_id JOIN core.source_documents s ON s.id=r.source_document_id "
                        "JOIN core.projects pr ON pr.id=f.project_id WHERE pr.id=%s AND f.normalized_value IS NOT NULL",
                        (project,)).fetchall()
    return {r["k"]: {"value": float(r["v"]), "page": (r["p"] or 0) + 1, "doc": r["doc"], "doc_id": str(r["revision_id"]), "by": "extracted fact"} for r in rows}


def clause_text(conn, edition: str, clause_no: str) -> str:
    rows = conn.execute("SELECT ch.text FROM standards.clauses c JOIN standards.editions e ON e.id=c.edition_id "
                        "JOIN standards.chunks ch ON ch.clause_id=c.id AND ch.chunk_type='clause_text' WHERE e.edition=%s AND c.clause_no=%s ORDER BY ch.id",
                        (edition, clause_no)).fetchall()
    return " ".join(r["text"].split("\n", 1)[-1] if "\n" in r["text"] else r["text"] for r in rows)


def page_text(conn, project: str, page: int, doc_like: str) -> tuple[str, str, str] | None:
    r = conn.execute("SELECT string_agg(c.text, ' ' ORDER BY c.char_start) AS t, max(s.filename) AS doc, max(c.revision_id::text) AS rid "
                     "FROM core.evidence_chunks c JOIN core.document_revisions r ON r.id=c.revision_id JOIN core.source_documents s ON s.id=r.source_document_id "
                     "WHERE c.is_active AND c.project_id=%s AND s.filename ILIKE %s AND c.pdf_page_index=%s", (project, doc_like, page - 1)).fetchone()
    return (r["t"], r["doc"], r["rid"]) if r and r["t"] else None


def verify_value(conn, project: str, value: float, page: int, quote: str, doc_like: str, by: str) -> dict:
    """Keep a read value only if its quote is on the page it names (same guard as extract_value)."""
    pt = page_text(conn, project, page, doc_like)
    if not pt or _ws(quote) not in _ws(pt[0]):
        return {"rejected": True, "reason": f"quote not found on p.{page}", "quote": quote}
    return {"value": float(value), "page": page, "doc": pt[1], "doc_id": pt[2], "quote": quote, "by": by}


_STD = re.compile(r"IRC\s*:\s*(SP\s*:\s*)?(\d+)\s*[-:–]\s*((?:19|20)\d\d)", re.I)


def cited_standards(conn, project: str) -> dict:
    """Codes the DPR cites (IRC:xx-yyyy / IRC:SP:xx-yyyy), with the first page each appears on."""
    out = {}
    for r in conn.execute("SELECT c.text, c.pdf_page_index AS p, s.filename AS doc FROM core.evidence_chunks c JOIN core.document_revisions r ON r.id=c.revision_id "
                          "JOIN core.source_documents s ON s.id=r.source_document_id WHERE c.is_active AND c.project_id=%s ORDER BY s.filename, c.pdf_page_index", (project,)):
        for m in _STD.finditer(r["text"] or ""):
            code = f"IRC:{'SP:' if m.group(1) else ''}{m.group(2)}-{m.group(3)}"
            out.setdefault(code, {"page": (r["p"] or 0) + 1, "doc": r["doc"]})
    return out
