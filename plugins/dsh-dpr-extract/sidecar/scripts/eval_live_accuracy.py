"""Score a live extraction run against the reference set.

Reference = AI first-pass review (frontier model reading page images, exploratory,
not gold) in pkg/02_review_results, plus human-review overrides when present.
Inputs come from HYP_DATA (default /workspace/hyp-live/data-private); NHAI values
never leave that folder. Prints aggregate metrics only; per-field detail is written
to $HYP_DATA/eval/ (private, not git).

Usage: HYP_DATA=... python3 scripts/eval_live_accuracy.py
"""
import csv, json, os, re, sys, datetime

D = os.environ.get("HYP_DATA", "/workspace/hyp-live/data-private")
RR = os.path.join(D, "pkg/02_review_results")
OUT = os.path.join(D, "eval")
HUMAN = os.path.join(D, "human_review/human_review.csv")  # optional overrides


def norm(v):
    if v is None:
        return None
    s = str(v).strip().lower().replace(",", "")
    s = re.sub(r"\s+", " ", s)
    try:
        return f"{float(s):g}"
    except ValueError:
        return s


def load_facts():
    return [json.loads(l) for l in open(os.path.join(D, "live/facts.jsonl"))]


def scalar_eval(facts):
    m = json.load(open(os.path.join(D, "nh753b.map.rebuilt.json")))
    live = {f["code"]: f.get("raw_value") for f in facts if f["kind"] == "scalar"}
    rows = []
    for mf in m["facts"]:
        pj = os.path.join(RR, mf["page"] + ".json")
        if not os.path.exists(pj):
            continue
        ref = {k["id"]: k["value"] for k in json.load(open(pj))["key_facts"]}.get(mf["fact"])
        if ref is None:
            continue
        got = live.get(mf["code"])
        n_ref, n_got = norm(ref), norm(got)
        if n_got is None:
            v = "missing"
        elif n_got == n_ref or (n_got and n_ref and n_got in n_ref and len(n_got) >= 4):
            v = "correct"
        else:
            v = "wrong"
        rows.append({"set": "scalar", "code": mf["code"], "page": mf["page"],
                     "reference": ref, "live": got, "verdict": v})
    return rows


def tcs_eval(facts):
    ref = []
    for i in range(1, 6):
        p = os.path.join(RR, "transcriptions", f"TS_p00{i}.tsv")
        for r in csv.reader(open(p), delimiter="\t"):
            if r and r[0].strip().isdigit():
                ref.append(r)
    live = {}
    for f in facts:
        if f["code"] == "tcs.row":
            v = json.loads(f["raw_value"])
            live[str(v.get("sr", "")).strip()] = v
    cols = [("from", 1), ("to", 2), ("length", 3), ("tcs_id", 4)]
    rows = []
    for r in ref:
        sr = r[0].strip()
        lv = live.get(sr)
        for c, idx in cols:
            got = None if lv is None else lv.get(c)
            n_got, n_ref = norm(got), norm(r[idx])
            v = "missing" if n_got in (None, "") else ("correct" if n_got == n_ref else "wrong")
            rows.append({"set": "tcs_cell", "code": f"tcs.row.{sr}.{c}", "page": "TS",
                         "reference": r[idx], "live": got, "verdict": v})
    return rows


def ch(s):
    a, b = str(s).split("+")
    return int(a) * 1000 + int(b)


def tcs_consistency(facts):
    rs = sorted((json.loads(f["raw_value"]) for f in facts if f["code"] == "tcs.row"),
                key=lambda v: int(v["sr"]))
    ok_len = ok_cont = n = 0
    for i, v in enumerate(rs):
        try:
            if ch(v["to"]) - ch(v["from"]) == int(float(v["length"])):
                ok_len += 1
            if i and rs[i - 1]["to"] == v["from"]:
                ok_cont += 1
            n += 1
        except Exception:
            pass
    return {"rows": len(rs), "length_equals_to_minus_from": ok_len,
            "chainage_continuous_links": ok_cont, "links_possible": max(len(rs) - 1, 0)}


def apply_human(rows):
    if not os.path.exists(HUMAN):
        return rows, 0
    ov = {}
    for r in csv.DictReader(open(HUMAN)):
        if (r.get("human_verdict") or "").strip():
            ov[r["code"]] = r
    n = 0
    for r in rows:
        h = ov.get(r["code"])
        if h:
            r["verdict"] = h["human_verdict"].strip().lower()
            r["human_note"] = h.get("note", "")
            n += 1
    return rows, n


def summarize(rows):
    c = sum(r["verdict"] == "correct" for r in rows)
    w = sum(r["verdict"] == "wrong" for r in rows)
    m = sum(r["verdict"] == "missing" for r in rows)
    ext = c + w
    return {"n": len(rows), "correct": c, "wrong": w, "missing": m,
            "precision_pct": round(100 * c / ext, 1) if ext else None,
            "recall_pct": round(100 * ext / len(rows), 1) if rows else None,
            "accuracy_pct": round(100 * c / len(rows), 1) if rows else None}


def main():
    facts = load_facts()
    rows = scalar_eval(facts) + tcs_eval(facts)
    rows, nh = apply_human(rows)
    verified = sum(1 for f in facts if f.get("verified", True))
    rep = {
        "generated": datetime.datetime.now().isoformat(timespec="seconds"),
        "reference": "AI first-pass review (frontier model, page images), exploratory not gold",
        "human_overrides_applied": nh,
        "scalar": summarize([r for r in rows if r["set"] == "scalar"]),
        "tcs_cells": summarize([r for r in rows if r["set"] == "tcs_cell"]),
        "all": summarize(rows),
        "tcs_self_consistency": tcs_consistency(facts),
        "facts_total": len(facts),
    }
    os.makedirs(OUT, exist_ok=True)
    json.dump(rep, open(os.path.join(OUT, "accuracy_summary.json"), "w"), indent=1)
    with open(os.path.join(OUT, "accuracy_detail.csv"), "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["set", "code", "page", "reference", "live", "verdict", "human_note"])
        w.writeheader(); [w.writerow({k: r.get(k, "") for k in w.fieldnames}) for r in rows]
    print(json.dumps(rep, indent=1))


if __name__ == "__main__":
    sys.exit(main())
