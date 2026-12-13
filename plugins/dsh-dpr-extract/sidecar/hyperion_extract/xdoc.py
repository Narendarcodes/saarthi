"""Cross-document rules: TCS-C7, XDOC-01, XDOC-02 (owner-approved 2026-12-05 23:31 IST), XDOC-SCH-01 (DPR vs Schedule, 13 Dec 2026).

Facts (parameter_code, raw_value JSON):

* ``tcs.row``             {sr, from, to, length, tcs_id}            the TCS schedule (see tcs.py)
* ``xdoc.tcs_ref_row``    {table, from, to, tcs_id, label?}         a row of another table that cites a TCS id
* ``xdoc.structure_total``{type, count, doc, table?}                a structure count stated in one document
* ``xdoc.summary_count``  {group, type, count, doc?}                a summary total (e.g. "Total VUP: 3")
* ``xdoc.summary_row``    {group, type, ref?}                       one listed row that the summary counts
* ``xdoc.structure_count``{type, count, doc, table, row_no}          a structure-table row read from the text layer (structures.py)

``doc`` is a document role such as ``schedule_b``, ``main_report`` or ``patsc``. ``group`` names one
summary table and the row lists it summarises inside the same document. The pure checks take plain
values, like validators.py, and return ``Finding`` lists (empty means passed).
"""
from __future__ import annotations

import json
import re
from collections import defaultdict

from .findings import record
from .normalize import chainage_to_m, norm_text
from .validators import Finding

REFERENCE_DOC = "schedule_b"
MAJOR_SUMMARY_DOCS = ("schedule_a", "schedule_b")


def _ids(v) -> set[str]:
    """'TCS-1 / TCS-2', 'TCS-1, TCS-2' or a list -> normalised id set."""
    if isinstance(v, (list, tuple)):
        parts = v
    else:
        parts = str(v or "").replace("&", "/").replace(",", "/").replace(" and ", "/").split("/")
    return {norm_text(p).replace(" ", "") for p in parts if str(p).strip()}


_COUNT_RE = re.compile(r"^\s*(\d+)\s*(?:nos?\.?|numbers?)?\s*$", re.I)


def _count(v):
    """Integer count; tolerates the DPR unit suffix ("26 Nos.", "06 No")."""
    m = _COUNT_RE.match(str(v)) if v is not None else None
    return int(m.group(1)) if m else None


# ------------------------------------------------------------------ pure checks

def check_tcs_anchored(ref_rows: list[dict], tcs_rows: list[dict]) -> list[Finding]:
    """TCS-C7. A cited row passes when a contiguous run of schedule rows, all carrying one of the cited
    ids and chained From == previous To, starts at the row's From and ends at its To (exact, metres)."""
    sched = [(chainage_to_m(r["from"]), chainage_to_m(r["to"]), _ids(r.get("tcs_id")), r) for r in tcs_rows]
    out = []
    for i, ref in enumerate(ref_rows):
        want = _ids(ref.get("tcs_id"))
        f, t = chainage_to_m(ref.get("from")), chainage_to_m(ref.get("to"))
        tag = f"{ref.get('table', 'table')} row {ref.get('label') or i + 1} ({ref.get('from')} to {ref.get('to')}, {ref.get('tcs_id')})"
        if not want or f is None or t is None:
            out.append(Finding("tcs_anchor_parse", "Minor", f"{tag}: TCS id or chainage not parseable", {"ref": i}))
            continue
        lo, hi = min(f, t), max(f, t)
        ok = False
        for s in range(len(sched)):
            a0, b0, ids0, _ = sched[s]
            if a0 != lo or not (ids0 & want):
                continue
            end = b0
            j = s
            while end is not None and end < hi and j + 1 < len(sched):
                a1, b1, ids1, _ = sched[j + 1]
                if a1 != end or not (ids1 & want):
                    break
                j, end = j + 1, b1
            if end == hi:
                ok = True
                break
        if ok:
            continue
        overlap = [k for k, (a, b, _, _) in enumerate(sched) if a is not None and b is not None and a < hi and b > lo]
        same = [k for k in overlap if sched[k][2] & want]
        why = "no TCS schedule row with that id overlaps it" if not same else \
              "TCS schedule rows with that id do not start and end at the same chainages"
        out.append(Finding("tcs_anchor", "Major", f"{tag}: {why}",
                           {"ref": i, "overlapping_rows": [sched[k][3].get("sr") for k in overlap],
                            "overlapping_ids": [sched[k][3].get("tcs_id") for k in overlap]}))
    return out


def check_structure_totals(stated: list[dict], reference_doc: str = REFERENCE_DOC) -> list[Finding]:
    """XDOC-01. ``stated`` = [{type, count, doc, table?}]. One finding per structure type that disagrees."""
    by_type = defaultdict(list)
    for i, s in enumerate(stated):
        by_type[norm_text(s["type"])].append((i, s, _count(s.get("count"))))
    out = []
    for typ, items in sorted(by_type.items()):
        vals = {c for _, _, c in items if c is not None}
        if len(vals) <= 1:
            continue
        ref = [c for _, s, c in items if s.get("doc") == reference_doc and c is not None]
        refv = ref[0] if len(set(ref)) == 1 else None
        if refv is not None:
            off = [(i, s, c) for i, s, c in items if c is not None and c != refv]
            sev = "Major"
            msg = f"{items[0][1]['type']}: {reference_doc} states {refv}; " + "; ".join(
                f"{s.get('doc')}{' ' + s['table'] if s.get('table') else ''} states {c}" for _, s, c in off)
        else:
            off = [(i, s, c) for i, s, c in items if c is not None]
            sev = "Major" if len(set(ref)) > 1 else "Minor"
            msg = f"{items[0][1]['type']}: documents disagree (" + "; ".join(
                f"{s.get('doc')}{' ' + s['table'] if s.get('table') else ''} {c}" for _, s, c in off) + ")"
        out.append(Finding("structure_total", sev, msg,
                           {"type": items[0][1]["type"], "reference": refv, "items": [i for i, _, _ in items],
                            "counts": {f"{s.get('doc')}:{s.get('table', '')}": c for _, s, c in items}}))
    return out


def check_summary_counts(summaries: list[dict], rows: list[dict]) -> list[Finding]:
    """XDOC-02. ``summaries`` = [{group, type, count, doc?}], ``rows`` = [{group, type}]."""
    n = defaultdict(int)
    for r in rows:
        n[(norm_text(r["group"]), norm_text(r["type"]))] += 1
    out = []
    for i, s in enumerate(summaries):
        key = (norm_text(s["group"]), norm_text(s["type"]))
        stated, listed = _count(s.get("count")), n.get(key, 0)
        if stated is None:
            out.append(Finding("summary_parse", "Minor", f"{s['group']} {s['type']}: total not a number ({s.get('count')!r})", {"summary": i}))
        elif stated != listed:
            sev = "Major" if s.get("doc") in MAJOR_SUMMARY_DOCS else "Minor"
            out.append(Finding("summary_count", sev, f"{s['group']}: summary states {stated} {s['type']} but {listed} rows are listed",
                               {"summary": i, "stated": stated, "listed": listed, "type": s["type"], "group": s["group"]}))
    return out


# ------------------------------------------------------------------ DB runner

def _facts(conn, pid, code):
    rs = conn.execute("SELECT * FROM core.fact_current WHERE project_id=%s AND parameter_code=%s "
                      "ORDER BY pdf_page_index, bbox[2] NULLS LAST, created_at, id", (pid, code)).fetchall()
    return [(r["id"], json.loads(r["raw_value"])) for r in rs]


def run(conn, pid: str) -> list[dict]:
    out = []
    # TCS-C7
    refs, sched = _facts(conn, pid, "xdoc.tcs_ref_row"), _facts(conn, pid, "tcs.row")
    if not refs or not sched:
        out.append(record(conn, pid, "TCS-C7", "Not evaluated", "no TCS-citing table rows" if not refs else "no TCS schedule rows", []))
    else:
        fs = check_tcs_anchored([d for _, d in refs], [d for _, d in sched])
        sr_id = {str(d.get("sr")): fid for fid, d in sched}
        for f in fs:
            ev = [refs[f.evidence["ref"]][0]] + [sr_id[str(s)] for s in f.evidence.get("overlapping_rows", []) if str(s) in sr_id]
            out.append(record(conn, pid, "TCS-C7", "Failed", f.message, ev, computed={**f.evidence, "severity": f.severity}))
        if not fs:
            out.append(record(conn, pid, "TCS-C7", "Passed", f"{len(refs)} TCS-citing rows match the schedule", [refs[0][0], refs[-1][0]]))
    # XDOC-01
    st = _facts(conn, pid, "xdoc.structure_total")
    if not st:
        out.append(record(conn, pid, "XDOC-01", "Not evaluated", "no structure totals", []))
    else:
        fs = check_structure_totals([d for _, d in st])
        for f in fs:
            out.append(record(conn, pid, "XDOC-01", "Failed", f.message, [st[i][0] for i in f.evidence["items"]], computed={**f.evidence, "severity": f.severity}))
        if not fs:
            out.append(record(conn, pid, "XDOC-01", "Passed", f"{len(st)} stated totals agree", [st[0][0], st[-1][0]]))
    # XDOC-02
    sm, rw = _facts(conn, pid, "xdoc.summary_count"), _facts(conn, pid, "xdoc.summary_row")
    if not sm:
        out.append(record(conn, pid, "XDOC-02", "Not evaluated", "no summary counts", []))
    else:
        fs = check_summary_counts([d for _, d in sm], [d for _, d in rw])
        bad = {f.evidence["summary"] for f in fs}
        for f in fs:
            s = sm[f.evidence["summary"]][1]
            ev = [sm[f.evidence["summary"]][0]] + [fid for fid, d in rw
                                                   if norm_text(d["group"]) == norm_text(s["group"]) and norm_text(d["type"]) == norm_text(s["type"])]
            out.append(record(conn, pid, "XDOC-02", "Failed", f.message, ev, computed={**f.evidence, "severity": f.severity}))
        good = [fid for i, (fid, _) in enumerate(sm) if i not in bad]
        if good:
            out.append(record(conn, pid, "XDOC-02", "Passed", f"{len(good)} summary counts match their rows", good))
    # XDOC-SCH-01
    out += run_counts_vs_schedule(conn, pid)
    return out


# ------------------------------------------------------------------ XDOC-SCH-01 (owner 13 Dec 2026): DPR vs Schedule

_CANON = [
    (r"fly ?overs?", "Flyover"),
    (r"major bridges?", "Major Bridge"),
    (r"minor bridges?", "Minor Bridge"),
    (r"(?:vup|vehicular under ?pass(?:es)?)", "Vehicular Underpass (VUP)"),
    (r"(?:lvup|light vehicular under ?pass(?:es)?)", "Light Vehicular Underpass (LVUP)"),
    (r"(?:svup|small vehicular under ?pass(?:es)?)", "Small Vehicular Underpass (SVUP)"),
    (r"(?:pup|pedestrian under ?pass(?:es)?)", "Pedestrian Underpass (PUP)"),
    (r"(?:cup|cattle under ?pass(?:es)?)", "Cattle Underpass (CUP)"),
    (r"box culverts?", "Box Culvert"),
    (r"pipe culverts?", "Pipe Culvert"),
    (r"(?:fob|foot ?over ?bridges?)", "Foot Over Bridge (FOB)"),
    (r"(?:rob|road over bridges?|rail(?:way)? over bridges?)", "Road Over Bridge (ROB)"),
    (r"(?:rub|road under bridges?|rail(?:way)? under bridges?)", "Road Under Bridge (RUB)"),
    (r"canal syphons?", "Canal Syphon"),
]
_CANON_RE = [(re.compile(rf"^{p}$"), name) for p, name in _CANON]
_NIL = {"-", "--", "nil", "none", "na", "n/a", ""}


def structure_type(name: str) -> str:
    """Canonical structure type, so "Box Culverts" (Schedule) and "Box Culvert" (DPR), or "VUP" and "Vehicular
    Underpass", are one row. A name outside the list keeps its own (whitespace/case-normalised) text."""
    t = re.sub(r"[^a-z/ ]", " ", str(name).lower())
    t = re.sub(r"\s+", " ", t).strip()
    for rx, canon in _CANON_RE:
        if rx.match(t):
            return canon
    return " ".join(w.capitalize() for w in t.split()) or str(name)


def canonical_types() -> list[str]:
    """The canonical structure types (the locator maps a row label to one of these, or "other")."""
    return [name for _, name in _CANON]


def _type_of(s: dict) -> str:
    """Canonical type of one stated row: the fixed name list first; the locator's validated meaning ("canon")
    only for a label the list does not know."""
    t = structure_type(s["type"])
    return s["canon"] if s.get("canon") in canonical_types() and t not in canonical_types() else t


def structure_count(v):
    """Printed count -> int: "95 Nos." -> 95, "02" -> 2, "-" / "Nil" -> 0 (none), anything else -> None."""
    if v is None or str(v).strip().lower().rstrip(".") in _NIL:
        return 0
    return _count(v)


def _side(s: dict) -> str:
    """'DPR Main Report Table 6-8' / 'Schedule B para 7.7' from the fact's doc role and table."""
    from .structures import doc_role_label
    return " ".join(x for x in (doc_role_label(s.get("doc", "")), s.get("table")) if x)


def check_counts_vs_schedule(dpr: list[dict], schedule: list[dict]) -> list[dict]:
    """XDOC-SCH-01. ``dpr`` / ``schedule`` = [{type, count, doc, table?}] (one structure-count table each).

    One result per structure type stated on either side: {type, state, severity, message, dpr, schedule, counts}
    where ``dpr`` / ``schedule`` are indexes into the inputs (None when that side has no row for the type).
    Passed when both print the same number; Failed when they differ or when one side lists a structure the
    other has no row for; Inconclusive when a count cannot be read. A type both sides leave nil ("-") or that
    only one side lists as nil is not reported. Counts are compared as printed integers, nothing is computed."""
    def index(items):
        out: dict[str, list[int]] = {}
        for i, s in enumerate(items):
            out.setdefault(_type_of(s), []).append(i)
        return out
    di, si = index(dpr), index(schedule)
    order = list(di) + [t for t in si if t not in di]
    res = []
    for typ in order:
        d = di.get(typ, [None])[0]
        s = si.get(typ, [None])[0]
        dc = structure_count(dpr[d]["count"]) if d is not None else None
        sc = structure_count(schedule[s]["count"]) if s is not None else None
        r = {"type": typ, "dpr": d, "schedule": s,
             "counts": {"dpr": dpr[d]["count"] if d is not None else None, "schedule": schedule[s]["count"] if s is not None else None}}
        dl = _side(dpr[d if d is not None else 0]) if dpr else "the DPR"
        sl = _side(schedule[s if s is not None else 0]) if schedule else "the Schedule"
        if (d is not None and dc is None) or (s is not None and sc is None):
            bad = dpr[d]["count"] if d is not None and dc is None else schedule[s]["count"]
            res.append({**r, "state": "Inconclusive", "severity": "Minor", "message": f"{typ}: count not readable ({bad!r})"})
        elif d is not None and s is not None:
            if dc == sc:
                if dc == 0:
                    continue
                res.append({**r, "state": "Passed", "severity": None, "message": f"{typ}: {dl} states {dpr[d]['count']}; {sl} states {schedule[s]['count']}"})
            else:
                res.append({**r, "state": "Failed", "severity": "Major", "message": f"{typ}: {dl} states {dpr[d]['count']}; {sl} states {schedule[s]['count']}"})
        elif d is not None:
            if dc:
                res.append({**r, "state": "Failed", "severity": "Major", "message": f"{typ}: {dl} states {dpr[d]['count']}; {sl} has no row for it"})
        elif sc:
            res.append({**r, "state": "Failed", "severity": "Major", "message": f"{typ}: {sl} states {schedule[s]['count']}; {dl} has no row for it"})
    return res


def _located_by(conn, fact_ids: list) -> dict:
    """Locator provenance of each fact (from its extraction artifact): {fact_id: {located_by, model, page, table, retrieval}}."""
    if not fact_ids:
        return {}
    rows = conn.execute("SELECT f.id, a.payload->'locator' AS loc FROM core.fact_current f JOIN core.extracted_artifacts a ON a.id=f.artifact_id "
                        "WHERE f.id = ANY(%s)", (list(fact_ids),)).fetchall()
    out = {}
    for r in rows:
        loc = r["loc"] if isinstance(r["loc"], dict) else (json.loads(r["loc"]) if r["loc"] else None)
        if loc:
            out[r["id"]] = {k: loc.get(k) for k in ("located_by", "model", "page", "table", "retrieval") if loc.get(k) is not None}
            if loc.get("llm", {}).get("rejected"):
                out[r["id"]]["llm_rejected"] = loc["llm"]["rejected"]
    return out


def run_counts_vs_schedule(conn, pid: str) -> list[dict]:
    """XDOC-SCH-01 on the stored facts. Reads the structure-count tables first when they were not read yet
    (structures.extract is idempotent; the locator places each table when a model is allowed, else the caption),
    then records one finding per structure type with the DPR fact first and the Schedule fact second, so the
    two-pane viewer shows the DPR left and the Schedule right. ``computed.located_by`` says how each side's table
    was found (provenance only: every count is read from the text layer)."""
    from . import structures
    summ = structures.extract(conn, pid)
    facts = _facts(conn, pid, structures.CODE)
    dpr = [(fid, d) for fid, d in facts if d.get("doc") in structures.DPR_DOC_TYPES]
    sch = [(fid, d) for fid, d in facts if str(d.get("doc", "")).startswith("schedule_")]
    if not dpr or not sch:
        missing = "the DPR structure table" if not dpr else "a Schedule structure summary"
        why = [u["reason"] for u in summ.get("unlocated", []) if u.get("reason") and
               ((u["doc_type"] in structures.DPR_DOC_TYPES) == (not dpr))]
        return [record(conn, pid, "XDOC-SCH-01", "Not evaluated", f"no structure counts read from {missing}" + (f" ({why[0]})" if why else ""), [])]
    if len({d.get("doc") for _, d in sch}) > 1:  # one Schedule is the reference: the first one that lists counts
        first = sorted({d.get("doc") for _, d in sch})[0]
        sch = [(fid, d) for fid, d in sch if d.get("doc") == first]
    prov = _located_by(conn, [fid for fid, _ in dpr[:1] + sch[:1]])
    out = []
    for r in check_counts_vs_schedule([d for _, d in dpr], [d for _, d in sch]):
        ev = ([dpr[r["dpr"]][0]] if r["dpr"] is not None else []) + ([sch[r["schedule"]][0]] if r["schedule"] is not None else [])
        comp = {"type": r["type"], "counts": r["counts"], "severity": r["severity"]}
        lb = {side: prov[items[0][0]] for side, items in (("dpr", dpr), ("schedule", sch)) if items[0][0] in prov}
        if lb:
            comp["located_by"] = lb
        out.append(record(conn, pid, "XDOC-SCH-01", r["state"], r["message"], ev, computed=comp))
    return out
