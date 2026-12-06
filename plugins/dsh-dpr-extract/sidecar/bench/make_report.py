"""Render metrics.json (from run_benchmark.py) as a markdown report. Carries no NHAI values."""
import json
import sys


def main(metrics_path: str, out_path: str) -> None:
    m = json.load(open(metrics_path, encoding="utf-8"))
    t, r = m["m6"]["tally"], m["m2"]["per_page"]
    rows = "\n".join(f"| {p} | {v['expected']} | {v['class']} | {v['primary']} | {'yes' if v['always_review'] else 'no'} |"
                     for p, v in r.items())
    pp = "\n".join(f"| {p} | {', '.join(e.get('pdf_flags', [])) or '-'} | {', '.join(e['baseline_flags']) or '-'} |"
                   for p, e in m["m1"]["per_page"].items())
    st = "\n".join(f"| {p} | " + " | ".join(str(v.get(k, 0)) for k in ("verified", "ocr_sourced", "conflict", "unextracted"))
                   + " |" for p, v in m["m6"]["per_page"].items())
    known = "\n".join(f"- {'PASS' if v else 'FAIL'}: {k}" for k, v in m["m7"]["known_caught"].items())
    dw = m["m1"]["done_when"]
    rep = f"""# Phase A scored run (M1, M2, M6, M7), generated {m['generated']}

**{m['label']}.** The reference is the 473 key facts and 12 table transcriptions from the 3 Dec
AI first-pass review. A human must confirm them before any figure here is quoted as accuracy.
Values from NHAI documents are deliberately left out of this report.

Inputs (local, never committed): the original DPR PDFs (SHA-256 checked against `selected_pages.csv`),
the review-kit baseline, the 20 page renders and the 20 review JSONs.

## M1 text layer and health. Done-when: {'MET' if dw['TD_p014_junk_layer'] and dw['PV_p033_hidden_text'] else 'NOT MET'}
- TD_p014 junk layer flagged: **{dw['TD_p014_junk_layer']}** (more than 50% single-character lines).
- PV_p033 hidden text flagged: **{dw['PV_p033_hidden_text']}**. In the original PDF the token is a white fill on a white
  background (`white_fill`). On the extracted-words path it has no ink on the render (`no_ink_on_render`).
  This settles the design doc's open item, "confirm in a PDF viewer".
- Pages with hidden text: {dw['hidden_text_pages']}. Pages with a junk layer: {dw['junk_layer_pages']}.
- 20-page sample PDF, pages flagged image-only: {m['m1'].get('sample_pdf_image_only_pages', 'not run')}.
- Two false positives were fixed during the run:
  - White headings on dark bands. Only white text on a light background now counts as hidden.
  - A raised "." in P&P labels. An exponent must now contain a digit.

| Page | Flags (original PDF) | Flags (extracted words + render) |
|---|---|---|
{pp}

## M2 router. Done-when (all pages routed correctly): {m['m2']['routed_correctly']}
The expected class comes mechanically from `selected_pages.csv`: its category, or `formula` for a report page
that has formulas but no table. The router reads only the text layer, the health flags and the page shape.
**Caveat:** the rules were tuned on these same pages, so this is not a held-out result.

| Page | Expected | Routed | Primary engine | Always human review |
|---|---|---|---|---|
{rows}

## M6 reconciliation. Done-when (every fact has a status): {t['every_fact_has_status']}
Engine values are the value each routed engine gave for each key fact (primary first, then fallback), as recorded in the
review JSONs. Phase B reads live engine output instead.

| Metric | Value |
|---|---|
| Facts | {t['facts']} |
| Verified (engine value = visible text layer) | {t['verified']} |
| OCR-sourced (of which corroborated) | {t['ocr_sourced']} ({t['ocr_sourced_corroborated']}) |
| Conflict, sent to human review | {t['conflict']} |
| Unextracted, sent to human review | {t['unextracted']} |
| Auto-accepted | {t['auto_accepted']} ({t['auto_accept_rate']}%) |
| **Auto-accepted but wrong against the reference** | **{t['auto_accepted_wrong']}** (precision {t['auto_accept_precision']}%) |
| Routed-engine silent errors / caught | {t['primary_engine_wrong']} / {t['primary_engine_wrong_caught']} |
| Human review queue | {t['to_review']} ({round(100 * t['to_review'] / t['facts'], 1)}%) |

Matching is by value on the page, not by bounding box, so a value placed in the wrong cell can still verify.
Bounding-box matching comes with the Phase B region crops.

| Page | Verified | OCR-sourced | Conflict | Unextracted |
|---|---|---|---|---|
{st}

## M7 validators. Done-when (5 known source inconsistencies + the PV_p021 MSA error): {m['m7']['known_caught_count']}
{known}

Findings outside the known set: {len(m['m7']['findings_beyond_known'])} (total findings {m['m7']['findings_total']}).
"""
    open(out_path, "w", encoding="utf-8").write(rep)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
