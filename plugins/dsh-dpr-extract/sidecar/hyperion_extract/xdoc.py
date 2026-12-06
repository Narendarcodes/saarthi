"""Cross-document rules: TCS-C7, XDOC-01, XDOC-02 (owner-approved 2026-12-05 23:31 IST).

Facts (parameter_code, raw_value JSON):

* ``tcs.row``             {sr, from, to, length, tcs_id}            the TCS schedule (see tcs.py)
* ``xdoc.tcs_ref_row``    {table, from, to, tcs_id, label?}         a row of another table that cites a TCS id
* ``xdoc.structure_total``{type, count, doc, table?}                a structure count stated in one document
* ``xdoc.summary_count``  {group, type, count, doc?}                a summary total (e.g. "Total VUP: 3")
* ``xdoc.summary_row``    {group, type, ref?}                       one listed row that the summary counts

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
    return out
