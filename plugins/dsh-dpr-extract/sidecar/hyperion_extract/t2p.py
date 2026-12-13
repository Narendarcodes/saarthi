"""M-T2P: Traffic-to-Pavement consistency auditor. Deterministic; reads only active canonical facts."""
from __future__ import annotations

import json

from .applicability import resolve_irc37
from .findings import record
from .normalize import norm_number, norm_text


def _facts(conn, project_id, prefix):
    rows = conn.execute("SELECT * FROM core.fact_current WHERE project_id=%s AND (parameter_code=%s OR parameter_code LIKE %s)",
                        (project_id, prefix, prefix + ".%")).fetchall()
    return {r["parameter_code"]: r for r in rows}


def _n(r):
    return None if r is None or r["normalized_value"] is None else float(r["normalized_value"])


def _unusable(*rows):
    """R7 (owner 13 Dec 2026): present facts whose value has no usable number ("5-6%", blank, "NA")."""
    return [r for r in rows if r is not None and _n(r) is None]


def _couldnt_confirm(conn, pid, rule, what, bad, fact_ids, **kw):
    """R7: record "Couldn't confirm" (Inconclusive) with the reason; the run goes on with the other checks."""
    raw = ", ".join(f"{b['parameter_code']} = {b['raw_value']!r}" for b in bad)
    return record(conn, pid, rule, "Inconclusive", f"{what}: no usable number ({raw})", fact_ids,
                  computed={"reason": "no usable number", "unusable": [b["parameter_code"] for b in bad]}, **kw)


def _pair_compare(conn, pid, rule, a_prefix, b_prefix, label, text=False):
    a, b = _facts(conn, pid, a_prefix), _facts(conn, pid, b_prefix)
    out = []
    sa = {k[len(a_prefix):]: v for k, v in a.items()}
    sb = {k[len(b_prefix):]: v for k, v in b.items()}
    keys = sorted(set(sa) | set(sb))
    if not keys:
        out.append(record(conn, pid, rule, "Not evaluated", f"{label}: no facts", []))
    for k in keys:
        x, y = sa.get(k), sb.get(k)
        name = f"{label}{k}" if k else label
        if x is None or y is None:
            have = [v["id"] for v in (x, y) if v]
            out.append(record(conn, pid, rule, "Inconclusive", f"{name}: present in only one report", have))
            continue
        if not text and (norm_number(x["raw_value"]) is None or norm_number(y["raw_value"]) is None):
            bad = [v for v in (x, y) if norm_number(v["raw_value"]) is None]
            out.append(_couldnt_confirm(conn, pid, rule, name, bad, [x["id"], y["id"]]))
            continue
        same = (norm_text(x["raw_value"]) == norm_text(y["raw_value"])) if text else (norm_number(x["raw_value"]) == norm_number(y["raw_value"]))
        state = "Passed" if same else "Failed"
        msg = f"{name}: {x['filename']} p{x['pdf_page_index'] + 1} = {x['raw_value']} vs {y['filename']} p{y['pdf_page_index'] + 1} = {y['raw_value']}"
        out.append(record(conn, pid, rule, state, msg, [x["id"], y["id"]], computed={"a": x["raw_value"], "b": y["raw_value"]}))
    return out


def run(conn, pid: str) -> list[dict]:
    res = []
    res += _pair_compare(conn, pid, "T2P-01", "traffic.vdf", "pavement.vdf", "VDF")
    res += _pair_compare(conn, pid, "T2P-02", "traffic.ldf", "pavement.ldf", "LDF")
    res += _pair_compare(conn, pid, "T2P-03", "traffic.count_location", "pavement.count_location", "Count location", text=True)
    res += _pair_compare(conn, pid, "T2P-04", "traffic.growth", "pavement.growth", "Growth")
    res += _pair_compare(conn, pid, "T2P-07", "traffic.survey_date", "pavement.survey_date", "Survey date", text=True)
    res.append(_t2p05(conn, pid))
    res += _t2p06(conn, pid)
    app = resolve_irc37(conn, pid)
    scope_facts = [f for f in app["basis"]["input_fact_ids"]]
    res.append(record(conn, pid, "T2P-08", "Review required" if app["outcome"] != "NOT_EVALUATED" else "Not evaluated",
                      f"IRC:37-2018 applicability: {app['outcome']} ({app['reason']})", scope_facts,
                      computed={"outcome": app["outcome"], "basis": app["basis"]}, applicability_id=app["applicability_id"]))
    if app["outcome"] == "NOT_EVALUATED" or app["basis"].get("scope") == "outside":
        for r in ("T2P-09", "T2P-10", "T2P-11", "T2P-12"):
            res.append(record(conn, pid, r, "Not evaluated", f"IRC:37-2018 applicability is {app['outcome']} ({app['basis'].get('scope', 'unknown')})",
                              scope_facts, applicability_id=app["applicability_id"]))
        return res
    res += _clause_checks(conn, pid, app["applicability_id"])
    return res


def _t2p05(conn, pid):
    f = _facts(conn, pid, "traffic")
    need = ["traffic.msa_formula", "traffic.A", "traffic.D", "traffic.F", "traffic.r", "traffic.n"]
    design = _facts(conn, pid, "pavement.design_msa").get("pavement.design_msa")
    have = [f[k]["id"] for k in need if k in f] + ([design["id"]] if design else [])
    if any(k not in f for k in need) or design is None:
        return record(conn, pid, "T2P-05", "Inconclusive", "design traffic recompute: report formula or an input is missing", have)
    form = norm_text(f["traffic.msa_formula"]["raw_value"]).replace(" ", "")
    if form not in ("365*a*d*f*((1+r)^n-1)/r", "365a((1+r)^n-1)/r*d*f", "n=365*[(1+r)^n-1]/r*a*d*f"):
        return record(conn, pid, "T2P-05", "Review required", f"report formula not in a recognised form: {f['traffic.msa_formula']['raw_value']}", have)
    bad = _unusable(*(f[k] for k in need[1:]), design)
    if bad:
        return _couldnt_confirm(conn, pid, "T2P-05", "design traffic recompute", bad, have)
    A, D, F, r, n = (_n(f[k]) for k in need[1:])
    r = r / 100 if r > 1 else r
    if r == 0:
        return record(conn, pid, "T2P-05", "Inconclusive", "design traffic recompute: growth rate r is 0, the formula divides by r", have,
                      computed={"reason": "r is 0"})
    calc = 365 * A * D * F * ((1 + r) ** n - 1) / r / 1e6
    rep = _n(design)
    ok = abs(calc - rep) <= 0.005 * max(abs(rep), 1e-9)
    return record(conn, pid, "T2P-05", "Passed" if ok else "Failed", f"design msa recomputed {calc:.2f} vs reported {rep}", have,
                  computed={"recomputed_msa": round(calc, 4), "reported": rep})


def _t2p06(conn, pid):
    yr, cum = _facts(conn, pid, "traffic.msa.year"), _facts(conn, pid, "traffic.msa.cum")
    years = sorted({k.rsplit(".", 1)[1] for k in yr} & {k.rsplit(".", 1)[1] for k in cum})
    if not years:
        return [record(conn, pid, "T2P-06", "Not evaluated", "no yearly/cumulative MSA facts", [])]
    out, running = [], 0.0
    for y in years:
        a, c = yr[f"traffic.msa.year.{y}"], cum[f"traffic.msa.cum.{y}"]
        bad = _unusable(a, c)
        if bad:  # R7: this year cannot be summed; later years would inherit the gap, so stop here
            out.append(_couldnt_confirm(conn, pid, "T2P-06", f"year {y} and later", bad, [c["id"], a["id"]]))
            return out
        running += _n(a)
        ok = abs(running - _n(c)) <= 0.01
        if not ok:
            out.append(record(conn, pid, "T2P-06", "Failed", f"year {y}: running sum {running:.2f} vs printed cumulative {c['raw_value']}",
                              [c["id"], a["id"]], computed={"running": round(running, 4)}))
            running = _n(c)  # resync so one bad cell is reported once
    if not out:
        out.append(record(conn, pid, "T2P-06", "Passed", f"cumulative MSA consistent for {len(years)} years",
                          [cum[f"traffic.msa.cum.{years[-1]}"]["id"]]))
    return out


def _clause_checks(conn, pid, app_id):
    out = []
    card9 = conn.execute("SELECT card FROM validation.rules WHERE id='T2P-09'").fetchone()["card"]
    ctype = _facts(conn, pid, "project.carriageway_type").get("project.carriageway_type")
    ldf = _facts(conn, pid, "pavement.ldf").get("pavement.ldf")
    if ctype and ldf and _unusable(ldf):
        out.append(_couldnt_confirm(conn, pid, "T2P-09", "LDF", [ldf], [ldf["id"], ctype["id"]], applicability_id=app_id))
    elif ctype and ldf and norm_text(ctype["raw_value"]).replace(" ", "_") in card9["table"]:
        exp = card9["table"][norm_text(ctype["raw_value"]).replace(" ", "_")]
        ok = abs(_n(ldf) - exp["ldf"]) < 1e-9
        out.append(record(conn, pid, "T2P-09", "Passed" if ok else "Failed",
                          f"LDF {ldf['raw_value']} vs IRC:37-2018 cl. {exp['subclause']} value {exp['ldf']} for {ctype['raw_value']}",
                          [ldf["id"], ctype["id"]], computed={"expected": exp}, applicability_id=app_id))
    else:
        out.append(record(conn, pid, "T2P-09", "Inconclusive", "carriageway type or LDF missing/unmapped", [x["id"] for x in (ctype, ldf) if x], applicability_id=app_id))
    g = _facts(conn, pid, "pavement.growth")
    if g:
        for k, v in sorted(g.items()):
            if _unusable(v):
                out.append(_couldnt_confirm(conn, pid, "T2P-10", k, [v], [v["id"]], applicability_id=app_id))
                continue
            pct = _n(v)
            pct = pct * 100 if pct is not None and pct < 1 else pct
            out.append(record(conn, pid, "T2P-10", "Passed" if pct >= 5.0 else "Failed", f"{k} = {v['raw_value']} vs minimum 5 per cent (cl. 4.2.2)",
                              [v["id"]], computed={"pct": pct}, applicability_id=app_id))
    else:
        out.append(record(conn, pid, "T2P-10", "Not evaluated", "no growth facts", [], applicability_id=app_id))
    dp, cat = _facts(conn, pid, "traffic.design_period").get("traffic.design_period"), _facts(conn, pid, "project.road_category").get("project.road_category")
    if dp and cat and _unusable(dp):
        out.append(_couldnt_confirm(conn, pid, "T2P-11", "design period", [dp], [dp["id"], cat["id"]], applicability_id=app_id))
    elif dp and cat:
        nh = norm_text(cat["raw_value"]) in ("nh", "national highway", "sh", "state highway", "urban road")
        state = "Passed" if (not nh or _n(dp) >= 20) else "Review required"
        out.append(record(conn, pid, "T2P-11", state, f"design period {dp['raw_value']} years, road category {cat['raw_value']} (cl. 4.3.1 recommends 20 years; advisory)",
                          [dp["id"], cat["id"]], applicability_id=app_id))
    else:
        out.append(record(conn, pid, "T2P-11", "Inconclusive", "design period or road category missing", [x["id"] for x in (dp, cat) if x], applicability_id=app_id))
    t = _facts(conn, pid, "traffic")
    keys12 = ("traffic.A", "traffic.P", "traffic.r", "traffic.x")
    bad12 = _unusable(*(t[k] for k in keys12 if k in t)) if all(k in t for k in keys12) else []
    if bad12:
        out.append(_couldnt_confirm(conn, pid, "T2P-12", "A = P(1+r)^x", bad12, [t[k]["id"] for k in keys12], applicability_id=app_id))
    elif all(k in t for k in ("traffic.P", "traffic.r", "traffic.x", "traffic.A")):
        P, r, x, A = (_n(t[k]) for k in ("traffic.P", "traffic.r", "traffic.x", "traffic.A"))
        r = r / 100 if r > 1 else r
        calc = P * (1 + r) ** x
        ok = abs(calc - A) <= 0.01 * max(A, 1e-9)
        out.append(record(conn, pid, "T2P-12", "Passed" if ok else "Failed", f"A recomputed {calc:.0f} vs reported {A:g} (eq 4.6)",
                          [t[k]["id"] for k in ("traffic.A", "traffic.P", "traffic.r", "traffic.x")], computed={"A_calc": round(calc, 2)}, applicability_id=app_id))
    return out
