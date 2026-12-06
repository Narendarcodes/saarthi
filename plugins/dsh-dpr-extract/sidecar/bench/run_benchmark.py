"""Proof-of-work harness: M1 + M2 + M6 + M7 on the NH-753B 20-page sample.

AI FIRST-PASS REVIEW, EXPLORATORY, NOT GOLD. The reference facts and table
transcriptions come from an AI first-pass review. A human must confirm them
before any number here is quoted as accuracy.

The data is confidential NHAI material and is NEVER committed. Point the
harness at local copies:

  python bench/run_benchmark.py \
      --kit       <NH753B_benchmark_package/01_input_kit> \
      --review    <NH753B_benchmark_package/02_review_results> \
      --originals <folder holding Reports/, Typical Cross Sections/, ...>  (optional) \
      --sample-pdf <nh753b_20_sample_pages.pdf>                              (optional) \
      --out       <output dir outside the repo>

Writes ``metrics.json`` (counts, page ids, check names: no NHAI values) and
``details.json`` (per-fact detail, which contains NHAI values: keep it local).
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from hyperion_extract.normalize import norm_number  # noqa: E402
from hyperion_extract.reconcile import reconcile_fact  # noqa: E402
from hyperion_extract.router import route  # noqa: E402
from hyperion_extract.textlayer import check_health, load_baseline_page, load_pdf_page  # noqa: E402
from hyperion_extract import validators as V  # noqa: E402

LABEL = "AI first-pass review, exploratory, not gold"

# Expected route, derived mechanically from selected_pages.csv (the router never reads it):
# category -> class; a pavement/traffic page whose content_types has 'formula' but no 'table' is 'formula'.
CATEGORY_CLASS = {"traffic_report": "traffic", "pavement_report": "pavement", "tcs_schedule": "tcs_schedule",
                  "tcs_drawing": "tcs_drawing", "plan_profile_drawing": "plan_profile",
                  "technical_schedule": "schedule_bc"}
ENGINE_OF = {"text-layer+ovis": "ovis"}


def expected_class(row: dict) -> str:
    ct = row["content_types"].split(";")
    cls = CATEGORY_CLASS.get(row["category"], "other")
    if cls in ("traffic", "pavement") and "formula" in ct and "table" not in ct:
        return "formula"
    return cls


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_tsv(p: Path) -> list[dict]:
    lines = [ln for ln in p.read_text(encoding="utf-8").splitlines() if ln and not ln.startswith("#")]
    return list(csv.DictReader(lines, delimiter="\t"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--review", required=True, type=Path)
    ap.add_argument("--originals", type=Path)
    ap.add_argument("--sample-pdf", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)

    pages = list(csv.DictReader(open(a.kit / "selected_pages.csv", encoding="utf-8")))
    dpi = {r["sample_id"]: float(r["dpi"]) for r in csv.DictReader(open(a.kit / "pages" / "render_manifest.csv"))}
    metrics: dict = {"label": LABEL, "generated": time.strftime("%Y-%m-%d %H:%M %Z"), "pages": len(pages)}
    details: dict = {"label": LABEL}

    # ---------------------------------------------------------------- M1
    layers, m1 = {}, {}
    sha_ok = {}
    for r in pages:
        pid = r["sample_id"]
        base_layer, img, ocr = load_baseline_page(a.kit / "baseline" / pid, a.kit / "pages" / f"{pid}.png", pid, dpi[pid])
        hb = check_health(base_layer, img, ocr)
        entry = {"baseline_flags": hb["flags"], "baseline_hidden": len(hb["hidden_text"])}
        layer = base_layer
        if a.originals:
            src = a.originals / r["source_file"]
            if src.exists():
                if src not in sha_ok:
                    sha_ok[src] = sha256(src) == r["source_sha256"]
                entry["source_sha256_match"] = sha_ok[src]
                pl, pimg, _, cover = load_pdf_page(src, int(r["pdf_page_index_1based"]) - 1, 300, pid)
                hp = check_health(pl, pimg, ocr, cover)   # region OCR reused from the kit
                entry.update({"pdf_flags": hp["flags"],
                              "pdf_hidden": [{"reason": h["reason"]} for h in hp["hidden_text"]],
                              "pdf_superscripts_rejoined": len(hp["superscript_loss"]),
                              "pdf_microtext": hp["microtext_tokens"],
                              "image_cover": hp["image_only"]["image_cover"]})
                layer = pl
            else:
                entry["source_missing"] = True
        layers[pid] = layer
        m1[pid] = entry
    td, pv = m1.get("TD_p014", {}), m1.get("PV_p033", {})
    def flagged(e, f):
        return f in e.get("pdf_flags", e.get("baseline_flags", [])) and f in e.get("baseline_flags", [])
    metrics["m1"] = {"per_page": m1,
                     "done_when": {"TD_p014_junk_layer": flagged(td, "junk_layer"),
                                   "PV_p033_hidden_text": flagged(pv, "hidden_text"),
                                   "hidden_text_pages": sorted(p for p, e in m1.items()
                                                               if "hidden_text" in e.get("pdf_flags", e["baseline_flags"])),
                                   "junk_layer_pages": sorted(p for p, e in m1.items()
                                                              if "junk_layer" in e.get("pdf_flags", e["baseline_flags"]))}}
    if a.sample_pdf and a.sample_pdf.exists():
        import pymupdf
        n = pymupdf.open(str(a.sample_pdf)).page_count
        flags = []
        for i in range(n):
            sl, simg, _, cov = load_pdf_page(a.sample_pdf, i, 72, f"sample_p{i + 1}")
            flags.append("image_only" in check_health(sl, simg, [], cov)["flags"])
        metrics["m1"]["sample_pdf_image_only_pages"] = f"{sum(flags)}/{n}"

    # ---------------------------------------------------------------- M2
    routes, ok = {}, 0
    for r in pages:
        pid = r["sample_id"]
        rt = route(layers[pid])
        exp = expected_class(r)
        routes[pid] = {"class": rt.page_class, "expected": exp, "correct": rt.page_class == exp,
                       "primary": rt.primary, "fallback": rt.fallback, "always_review": rt.always_review,
                       "escalations": rt.escalations[:-1]}
        ok += rt.page_class == exp
    metrics["m2"] = {"routed_correctly": f"{ok}/{len(pages)}", "per_page": routes}

    # ---------------------------------------------------------------- M6
    tally = {"facts": 0, "verified": 0, "ocr_sourced": 0, "ocr_sourced_corroborated": 0, "conflict": 0,
             "unextracted": 0, "auto_accepted": 0, "auto_accepted_wrong": 0, "to_review": 0,
             "primary_engine_wrong": 0, "primary_engine_wrong_caught": 0, "primary_engine_correct": 0,
             "primary_engine_missing": 0}
    per_status_page, fact_rows = {}, []
    for r in pages:
        pid = r["sample_id"]
        rv = json.loads((a.review / f"{pid}.json").read_text(encoding="utf-8"))
        rt = routes[pid]
        pe = ENGINE_OF.get(rt["primary"], rt["primary"])
        fe = ENGINE_OF.get(rt["fallback"], rt["fallback"])
        eng = rv["engines"]
        for f in rv["key_facts"]:
            fid = f["id"]
            def given(e):
                ed = eng.get(e) or {}
                if not ed.get("ran"):
                    return None, None
                v = ed["fact_verdicts"].get(fid, {})
                return (v.get("given") if v.get("verdict") in ("correct", "wrong") else None), v.get("verdict")
            pv_, pverd = given(pe)
            fv_, fverd = given(fe) if fe in eng else (None, None)
            res = reconcile_fact(fid, layers[pid], (pe, pv_), (fe, fv_))
            chosen_verdict = pverd if res.engine == pe else fverd
            tally["facts"] += 1
            tally[res.status] += 1
            if res.status == "ocr_sourced" and res.corroborated:
                tally["ocr_sourced_corroborated"] += 1
            if res.auto_accepted:
                tally["auto_accepted"] += 1
                if chosen_verdict != "correct":
                    tally["auto_accepted_wrong"] += 1
            else:
                tally["to_review"] += 1
            if pverd == "wrong":
                tally["primary_engine_wrong"] += 1
                if not (res.auto_accepted and res.engine == pe):
                    tally["primary_engine_wrong_caught"] += 1
            elif pverd == "correct":
                tally["primary_engine_correct"] += 1
            else:
                tally["primary_engine_missing"] += 1
            per_status_page.setdefault(pid, {}).setdefault(res.status, 0)
            per_status_page[pid][res.status] += 1
            fact_rows.append({"page": pid, **res.to_dict(), "chosen_verdict": chosen_verdict,
                              "reference": f["value"]})
    n = tally["facts"]
    tally["auto_accept_rate"] = round(100 * tally["auto_accepted"] / n, 1)
    tally["auto_accept_precision"] = round(100 * (tally["auto_accepted"] - tally["auto_accepted_wrong"])
                                           / max(1, tally["auto_accepted"]), 1)
    tally["every_fact_has_status"] = all(x["status"] in ("verified", "ocr_sourced", "conflict", "unextracted")
                                         for x in fact_rows)
    metrics["m6"] = {"tally": tally, "per_page": per_status_page,
                     "engine_values_from": "the 'given' value each engine produced for each key fact, as recorded in the review JSONs"}
    details["m6_facts"] = fact_rows

    # ---------------------------------------------------------------- M7
    T = a.review / "transcriptions"
    found: list[dict] = []
    def add(fs, source):
        for x in fs:
            d = x.to_dict(); d["source"] = source; found.append(d)

    # Chainage schedule (TS_p001..005 as one table, cross-page continuity included)
    ts_rows = []
    for pid in ["TS_p001", "TS_p002", "TS_p003", "TS_p004", "TS_p005"]:
        for row in read_tsv(T / f"{pid}.tsv"):
            ts_rows.append({"sr": row["Sr. No."], "from": row["From"], "to": row["To"], "length": row["Length (m)"]})
    add(V.check_chainage_lengths(ts_rows, "TS_p001-005"), "transcription")
    # TD location tables
    for pid in ["TD_p002", "TD_p006", "TD_p014"]:
        rows = read_tsv(T / f"{pid}.tsv")
        body = [x for x in rows if (x.get("Sr. No.") or "").strip().isdigit()]
        lf = V.check_chainage_lengths([{"sr": x["Sr. No."], "from": x["From"], "to": x["To"], "length": x["Length"]}
                                       for x in body], pid)
        add([x for x in lf if x.check != "chainage_continuity"], "transcription")  # location rows are not continuous
        tot = [x for x in rows if "TOTAL" in (x.get("Sr. No.") or "").upper() or "TOTAL" in (x.get("From") or "").upper()]
        if tot:
            add(V.check_total([x["Length"] for x in body], tot[0].get("Length"), f"{pid} location total", pid),
                "transcription")
    # Schedule B slip roads
    sb = [x for x in read_tsv(T / "SB_p008.tsv") if x["Sr. No."].strip().isdigit()]
    add(V.check_row_total([{"sr": x["Sr. No."], "lhs": x["LHS"], "rhs": x["RHS"], "total": x["Total (m)"]}
                           for x in sb], "SB_p008"), "transcription")
    # MSA: the approved table, then the granite-500m output for the same table
    pvt = read_tsv(T / "PV_p021.tsv")
    years = [x["Year"] for x in pvt]
    add(V.check_cumulative(years, [x["Total MSA"] for x in pvt], [x["Cumulative MSA"] for x in pvt], "PV_p021"),
        "transcription")
    rv21 = json.loads((a.review / "PV_p021.json").read_text(encoding="utf-8"))
    # key facts located at "<year> Cumulative MSA" (no NHAI values hard-coded here)
    loc_year = {f["id"]: f["location"].split()[0] for f in rv21["key_facts"]
                if f["location"].endswith("Cumulative MSA") and f["location"].split()[0].isdigit()}
    g = rv21["engines"]["granite-500m"]["fact_verdicts"]
    cum_engine = [x["Cumulative MSA"] for x in pvt]
    for fid, y in loc_year.items():
        v = g.get(fid, {})
        if v.get("verdict") in ("correct", "wrong") and y in years:
            cum_engine[years.index(y)] = v.get("given")
    add(V.check_cumulative(years, [x["Total MSA"] for x in pvt], cum_engine, "PV_p021"), "engine:granite-500m")
    # VDF across chapters, from the text-layer tables (pdfplumber, run on the original PDFs)
    def vdf(pid):
        tabs = json.loads((a.kit / "baseline" / pid / "pdfplumber_tables.json").read_text(encoding="utf-8"))
        for t in tabs.get("tables", []):
            rows = t if isinstance(t, list) else t.get("rows", [])
            if rows and rows[0] and "LCV" in [str(c).replace("\n", " ") for c in rows[0]]:
                hdr = [str(c).replace("\n", " ") for c in rows[0]]
                return {k: rows[1][i] for i, k in enumerate(hdr) if k in ("LCV", "Bus", "2-Axle", "3-Axle", "Multi Axle")}
        return {}
    add(V.check_vdf_consistency(vdf("TR_p134"), vdf("PV_p015"), "TR_p134", "PV_p015"), "text-layer tables")
    # Year ranges and required fields, from the text layer of every report page
    for r in pages:
        pid = r["sample_id"]
        if r["category"] in ("traffic_report", "pavement_report"):
            add(V.check_year_ranges(layers[pid].text, pid), "text layer")
    # Title vs drawing: TD_p014 (title from the text layer, labels from visible tokens)
    td_text = layers["TD_p014"].text
    title = next((ln for ln in td_text.splitlines() if "CONNECTING" in ln.upper() and "WITH" in ln.upper()), "")
    labels = [ln for ln in td_text.splitlines()[:400] if "CONNECTING" in ln.upper()]
    add(V.check_title_vs_drawing(title, labels, "TD_p014"), "text layer")
    for pid in ["TD_p002", "TD_p006"]:
        tt = layers[pid].text
        ttl = next((ln for ln in tt.splitlines() if "CONNECTING" in ln.upper() and "WITH" in ln.upper()), "")
        add(V.check_title_vs_drawing(ttl, [ln for ln in tt.splitlines() if "CONNECTING" in ln.upper()], pid),
            "text layer")
    # P&P structure labels, every chainage that carries a structure label
    pp = layers["PP_p012"]
    chs = sorted({t.text for t in pp.tokens if norm_number(t.text) and "+" in t.text})
    for ch in chs:
        add(V.check_structure_labels(pp.tokens, ch, "PP_p012"), "text layer")

    known = {
        "K1 VDF class swap, traffic vs pavement chapter (TR_p134 / PV_p015)": any(x["check"] == "vdf_swap" for x in found),
        "K2 TCS title vs drawing, connecting road (TD_p014)": any(x["check"] == "title_vs_drawing"
                                                                and x["evidence"].get("page") == "TD_p014" for x in found),
        "K3 Schedule B row total vs LHS+RHS (SB_p008 row 20)": any(x["check"] == "row_total" and str(x["evidence"].get("row")) == "20"
                                                      for x in found),
        "K4 growth-rate period ends before it starts (PV_p019)": any(x["check"] == "year_range" and x["evidence"].get("page") == "PV_p019" for x in found),
        "K5 P&P structure type labelled two ways at one chainage (PP_p012)": any(
            x["check"] == "structure_label" and x["evidence"].get("page") == "PP_p012" for x in found),
        "K6 cumulative MSA running sum, granite-500m output (PV_p021)": any(x["check"] == "cumulative_msa" and x["source"].startswith("engine")
                                                            for x in found),
    }
    expected_sigs = {"vdf_swap", "title_vs_drawing:TD_p014", "row_total:SB_p008", "year_range:PV_p019",
                     "structure_label:PP_p012", "cumulative_msa:engine"}
    def sig(x):
        p = x["evidence"].get("page", "")
        if x["check"] == "vdf_swap":
            return "vdf_swap"
        if x["check"] == "cumulative_msa":
            return "cumulative_msa:engine" if x["source"].startswith("engine") else "cumulative_msa:transcription"
        if x["check"] == "row_total":
            return f"row_total:{p}" if str(x['evidence'].get('row')) == "20" else f"row_total:{p}:{x['evidence'].get('row')}"
        return f"{x['check']}:{p}"
    other = [x for x in found if sig(x) not in expected_sigs]
    metrics["m7"] = {"known_caught": known, "known_caught_count": f"{sum(known.values())}/{len(known)}",
                     "findings_total": len(found),
                     "findings_beyond_known": [{"check": x["check"], "page": x["evidence"].get("page"),
                                                "source": x["source"]} for x in other],
                     "checks_run": sorted({x for x in ["chainage_lengths", "column_total", "row_total", "cumulative_msa",
                                                        "vdf_consistency", "year_range", "title_vs_drawing",
                                                        "structure_label"]})}
    details["m7_findings"] = found

    (a.out / "metrics.json").write_text(json.dumps(metrics, indent=1, ensure_ascii=False), encoding="utf-8")
    (a.out / "details.json").write_text(json.dumps(details, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"m1_done": metrics["m1"]["done_when"], "m2": metrics["m2"]["routed_correctly"],
                      "m6": metrics["m6"]["tally"], "m7": metrics["m7"]["known_caught_count"],
                      "m7_extra": metrics["m7"]["findings_beyond_known"]}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
