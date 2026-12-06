# Phase A scored run (M1, M2, M6, M7), generated 2026-12-03 19:05 UTC

**AI first-pass review, exploratory, not gold.** The reference is the 473 key facts and 12 table transcriptions from the 3 Dec
AI first-pass review. A human must confirm them before any figure here is quoted as accuracy.
Values from NHAI documents are deliberately left out of this report.

Inputs (local, never committed): the original DPR PDFs (SHA-256 checked against `selected_pages.csv`),
the review-kit baseline, the 20 page renders and the 20 review JSONs.

## M1 text layer and health. Done-when: MET
- TD_p014 junk layer flagged: **True** (more than 50% single-character lines).
- PV_p033 hidden text flagged: **True**. In the original PDF the token is a white fill on a white
  background (`white_fill`). On the extracted-words path it has no ink on the render (`no_ink_on_render`).
  This settles the design doc's open item, "confirm in a PDF viewer".
- Pages with hidden text: ['PV_p033']. Pages with a junk layer: ['TD_p014'].
- 20-page sample PDF, pages flagged image-only: 20/20.
- Two false positives were fixed during the run:
  - White headings on dark bands. Only white text on a light background now counts as hidden.
  - A raised "." in P&P labels. An exponent must now contain a digit.

| Page | Flags (original PDF) | Flags (extracted words + render) |
|---|---|---|
| TR_p021 | - | - |
| TR_p134 | - | - |
| TR_p135 | - | - |
| TR_p154 | - | - |
| PV_p015 | - | - |
| PV_p016 | - | - |
| PV_p019 | - | - |
| PV_p021 | - | - |
| PV_p033 | hidden_text, superscript_loss | hidden_text, superscript_loss |
| TS_p001 | - | - |
| TS_p002 | - | - |
| TS_p003 | - | - |
| TS_p004 | - | - |
| TS_p005 | - | - |
| TD_p002 | image_only_regions, microtext | image_only_regions, microtext |
| TD_p006 | image_only_regions, microtext | image_only_regions, microtext |
| TD_p014 | junk_layer, image_only_regions, microtext | junk_layer, image_only_regions, microtext |
| PP_p012 | - | - |
| SB_p008 | - | - |
| SC_p004 | - | - |

## M2 router. Done-when (all pages routed correctly): 20/20
The expected class comes mechanically from `selected_pages.csv`: its category, or `formula` for a report page
that has formulas but no table. The router reads only the text layer, the health flags and the page shape.
**Caveat:** the rules were tuned on these same pages, so this is not a held-out result.

| Page | Expected | Routed | Primary engine | Always human review |
|---|---|---|---|---|
| TR_p021 | traffic | traffic | xiaomi-region | no |
| TR_p134 | traffic | traffic | xiaomi-region | no |
| TR_p135 | traffic | traffic | xiaomi-region | no |
| TR_p154 | traffic | traffic | xiaomi-region | no |
| PV_p015 | pavement | pavement | xiaomi-region | no |
| PV_p016 | pavement | pavement | xiaomi-region | no |
| PV_p019 | pavement | pavement | xiaomi-region | no |
| PV_p021 | pavement | pavement | xiaomi-region | no |
| PV_p033 | formula | formula | ovis | yes |
| TS_p001 | tcs_schedule | tcs_schedule | xiaomi-region | no |
| TS_p002 | tcs_schedule | tcs_schedule | xiaomi-region | no |
| TS_p003 | tcs_schedule | tcs_schedule | xiaomi-region | no |
| TS_p004 | tcs_schedule | tcs_schedule | xiaomi-region | no |
| TS_p005 | tcs_schedule | tcs_schedule | xiaomi-region | no |
| TD_p002 | tcs_drawing | tcs_drawing | granite-2b | yes |
| TD_p006 | tcs_drawing | tcs_drawing | granite-2b | yes |
| TD_p014 | tcs_drawing | tcs_drawing | granite-2b | yes |
| PP_p012 | plan_profile | plan_profile | text-layer+ovis | yes |
| SB_p008 | schedule_bc | schedule_bc | xiaomi-region | no |
| SC_p004 | schedule_bc | schedule_bc | xiaomi-region | no |

## M6 reconciliation. Done-when (every fact has a status): True
Engine values are the value each routed engine gave for each key fact (primary first, then fallback), as recorded in the
review JSONs. Phase B reads live engine output instead.

| Metric | Value |
|---|---|
| Facts | 473 |
| Verified (engine value = visible text layer) | 374 |
| OCR-sourced (of which corroborated) | 29 (25) |
| Conflict, sent to human review | 44 |
| Unextracted, sent to human review | 26 |
| Auto-accepted | 399 (84.4%) |
| **Auto-accepted but wrong against the reference** | **0** (precision 100.0%) |
| Routed-engine silent errors / caught | 1 / 1 |
| Human review queue | 74 (15.6%) |

Matching is by value on the page, not by bounding box, so a value placed in the wrong cell can still verify.
Bounding-box matching comes with the Phase B region crops.

| Page | Verified | OCR-sourced | Conflict | Unextracted |
|---|---|---|---|---|
| TR_p021 | 25 | 0 | 1 | 0 |
| TR_p134 | 17 | 0 | 0 | 0 |
| TR_p135 | 23 | 0 | 2 | 0 |
| TR_p154 | 24 | 0 | 1 | 0 |
| PV_p015 | 17 | 0 | 0 | 0 |
| PV_p016 | 17 | 0 | 2 | 0 |
| PV_p019 | 18 | 0 | 1 | 0 |
| PV_p021 | 24 | 0 | 2 | 0 |
| PV_p033 | 19 | 0 | 4 | 0 |
| TS_p001 | 23 | 0 | 2 | 0 |
| TS_p002 | 24 | 0 | 0 | 0 |
| TS_p003 | 22 | 0 | 1 | 0 |
| TS_p004 | 25 | 0 | 0 | 0 |
| TS_p005 | 21 | 0 | 0 | 0 |
| TD_p002 | 18 | 8 | 3 | 1 |
| TD_p006 | 16 | 0 | 11 | 1 |
| TD_p014 | 0 | 21 | 0 | 3 |
| PP_p012 | 7 | 0 | 2 | 21 |
| SB_p008 | 21 | 0 | 4 | 0 |
| SC_p004 | 13 | 0 | 8 | 0 |

## M7 validators. Done-when (5 known source inconsistencies + the PV_p021 MSA error): 6/6
- PASS: K1 VDF class swap, traffic vs pavement chapter (TR_p134 / PV_p015)
- PASS: K2 TCS title vs drawing, connecting road (TD_p014)
- PASS: K3 Schedule B row total vs LHS+RHS (SB_p008 row 20)
- PASS: K4 growth-rate period ends before it starts (PV_p019)
- PASS: K5 P&P structure type labelled two ways at one chainage (PP_p012)
- PASS: K6 cumulative MSA running sum, granite-500m output (PV_p021)

Findings outside the known set: 0 (total findings 7).

## Notes on this run (2026-12-04)
- All 6 original PDFs were found in Drive folder "NH753B Sagbara Netrang". SHA-256 matches for all 20 pages.
- Of the 44 conflicts, 43 carry a value the reference marks correct. They are string-matching misses: multi-line titles, formula notation, and values split across tokens. They add review load, not errors.
- Validator inputs:
  - Text layer of the original PDFs: year ranges, title vs drawing, P&P labels.
  - pdfplumber text-layer tables: VDF.
  - First-pass transcriptions: TCS schedule lengths and cross-page continuity, TD location totals, Schedule B row totals, PV_p021 cumulative MSA.
  - granite-500m's PV_p021 output. That gives 2 findings: the dropped digit, and its knock-on in the following year.
- Not done:
  - M8 (wire the UI to the facts JSON).
  - The TS DSH plugin wrapper.
  - Phase B live engines.
  - Cell-level scoring of the 1,253 transcribed cells.
  - A held-out page set for the router and thresholds.
