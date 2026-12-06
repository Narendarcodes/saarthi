"""M-TCS: TCS schedule integrity auditor (TCS-01..06, TCS-08). Rows are facts with parameter_code 'tcs.row'
and raw_value JSON {sr, from, to, length, tcs_id, page}; the drawing register is 'tcs.drawing' facts."""
from __future__ import annotations

import json

from .findings import record
from .normalize import chainage_to_m, norm_text
from .validators import check_chainage_lengths, check_duplicate_rows


def _rows(conn, pid):
    # Reading order: page, then the row's position on the page (bbox y, top-left origin), then insertion.
    # created_at alone is not an order: rows inserted in one transaction share the same now().
    rs = conn.execute("SELECT * FROM core.fact_current WHERE project_id=%s AND parameter_code='tcs.row' "
                      "ORDER BY pdf_page_index, bbox[2] NULLS LAST, created_at, id", (pid,)).fetchall()
    return [(r, json.loads(r["raw_value"])) for r in rs]


def run(conn, pid: str, coverage: tuple[str, str] | None = None, discontinuities: list[tuple[str, str]] | None = None) -> list[dict]:
    rows = _rows(conn, pid)
    out = []
    if not rows:
        return [record(conn, pid, r, "Not evaluated", "no TCS schedule rows", []) for r in ("TCS-01", "TCS-02", "TCS-03", "TCS-04", "TCS-05", "TCS-06", "TCS-08")]
    ids = {i: f["id"] for i, (f, _) in enumerate(rows)}
    data = [d for _, d in rows]
    by_sr = {str(d.get("sr")): ids[i] for i, d in enumerate(data)}
    found = {"TCS-01": [], "TCS-02": [], "TCS-03": []}
    for f in check_chainage_lengths(data, tol_m=0.0):
        rid = by_sr.get(str(f.evidence.get("row")))
        rule = {"chainage_parse": "TCS-01", "chainage_order": "TCS-01", "length_vs_chainage": "TCS-02", "chainage_continuity": None}[f.check]
        if rule:
            found[rule].append(record(conn, pid, rule, "Failed", f.message, [rid], computed=f.evidence))
    starts = [chainage_to_m(d["from"]) for d in data]
    for i in range(1, len(starts)):
        if starts[i] is not None and starts[i - 1] is not None and starts[i] < starts[i - 1]:
            found["TCS-03"].append(record(conn, pid, "TCS-03", "Review required", f"row {data[i].get('sr')} starts before the previous row", [ids[i], ids[i - 1]]))
    for rule, lst in found.items():
        out += lst or [record(conn, pid, rule, "Passed", f"{len(data)} rows checked", [ids[0], ids[len(ids) - 1]])]
    dup = check_duplicate_rows([(d.get("sr"),) for d in data]) + check_duplicate_rows([(d["from"], d["to"], d.get("tcs_id")) for d in data])
    out += [record(conn, pid, "TCS-04", "Failed", f.message, [ids[f.evidence["row"] - 1]]) for f in dup] or [record(conn, pid, "TCS-04", "Passed", "no duplicates", [ids[0]])]
    out += _coverage(conn, pid, data, ids, coverage, discontinuities or [])
    reg = {norm_text(r["raw_value"]) for r in conn.execute("SELECT raw_value FROM core.fact_current WHERE project_id=%s AND parameter_code='tcs.drawing'", (pid,)).fetchall()}
    if not reg:
        out.append(record(conn, pid, "TCS-06", "Inconclusive", "no drawing register facts", [ids[0]]))
    else:
        miss = [(i, d) for i, d in enumerate(data) if d.get("tcs_id") and norm_text(d["tcs_id"]) not in reg]
        out += [record(conn, pid, "TCS-06", "Failed", f"row {d.get('sr')}: {d['tcs_id']} not in drawing register", [ids[i]]) for i, d in miss] or \
               [record(conn, pid, "TCS-06", "Passed", "all TCS ids found in register", [ids[0]])]
    srs = [int(d["sr"]) for d in data if str(d.get("sr", "")).isdigit()]
    gaps = [(a, b) for a, b in zip(srs, srs[1:]) if b != a + 1]
    out += [record(conn, pid, "TCS-08", "Failed", f"serial jumps {a} -> {b} (lost or duplicated row at a page break?)",
                   [by_sr[str(a)], by_sr[str(b)]]) for a, b in gaps] or [record(conn, pid, "TCS-08", "Passed", "serials contiguous", [ids[0]])]
    return out


def _coverage(conn, pid, data, ids, coverage, disc):
    if coverage is None:
        return [record(conn, pid, "TCS-05", "Inconclusive", "project coverage unknown (owner decision O2)", [ids[0]])]
    lo, hi = chainage_to_m(coverage[0]), chainage_to_m(coverage[1])
    dd = [(chainage_to_m(a), chainage_to_m(b)) for a, b in disc]
    out = []
    for i in range(1, len(data)):
        prev_to, f = chainage_to_m(data[i - 1]["to"]), chainage_to_m(data[i]["from"])
        if prev_to is None or f is None:
            continue
        if f > prev_to and lo <= prev_to and f <= hi and not any(a <= prev_to and f <= b for a, b in dd):
            out.append(record(conn, pid, "TCS-05", "Review required", f"gap {data[i-1]['to']} to {data[i]['from']} inside coverage, not declared", [ids[i - 1], ids[i]]))
        if f < prev_to:
            out.append(record(conn, pid, "TCS-05", "Failed", f"overlap at {data[i]['from']} (previous To {data[i-1]['to']})", [ids[i - 1], ids[i]]))
    return out or [record(conn, pid, "TCS-05", "Passed", "no undeclared gaps or overlaps", [ids[0]])]
