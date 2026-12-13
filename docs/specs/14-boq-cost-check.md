# Spec 14: BOQ cost check (min scope, built on DSH)

Status: DRAFT (G4, G1, G2 built 13 Dec 2026, local commits). Owner approved D1–D9 with the proposed defaults on 13 Dec 2026, 02:55 IST. Written 13 Dec 2026, 03:10 IST. Builds on `projects/saarthi/proposals/2026-12-12-boq-plan.md` (memory repo).
Tier: C3, because it includes a schema migration. Timing: after the 14 Dec 11:00 IST demo (D9).

## 1. Why
| Evidence (verified 13 Dec on box, `src/inputs/boq/`) | Meaning |
|---|---|
| `Cost Estimate - Road works (R4) (15.09.2026).xlsx` has 74 sheets, 18 of them `Abs-*`. | The workbook is a real source document, and it needs cell-level citations. |
| `'TCS Schedule'` has 53 rows covering 136,100 → 170,823 m (Σ 34,723 m). The PDF TCS schedule has 126 rows (Σ 56,230 m). | Plan finding F1: the workbook is 21,507 m short, which puts every TCS-driven quantity in doubt. |
| The plan's F2–F6 (other-project TCS text, RECAP formula quirks, Abs totals ≠ Σ items) were verified 12 Dec. | Officers need deterministic checks they can trace to `Sheet!Cell`. |
| Owner rule, 12 Dec 16:54 IST: the LLM never calculates. | The language model never guesses calculations: it calls Saarthi's deterministic calculators (a tool or a live formula) for every figure, then reads, compares and explains the results. |

## 2. Scope
**In (min scope):** B0 (spec + ADR-002), B2a (office formats in registry), B1 (migration 0012), B2 (workbook importer), B4 (length reconciliation, BOQ-L1..L4), B5 (arithmetic, BOQ-A1..A6), B10 (observations), B13 (tests + reviews), plus the DSH glue in tickets G1–G3 below.
**Out (deferred):** B3 (mapping UI), B6 (source map), B7 (recompute by class), B8 (tolerance UI), B9 (bands), B11 (full xlsx export), B12 (R0↔R1 diff). Geometry from the 656 MB Curve Reports zip is also out.

## 3. DSH capabilities we reuse (thin glue only)
| Need | DSH capability (in `src/saarthi`) | How Spec 14 uses it |
|---|---|---|
| Read and write xlsx | `@deepseek-ai/dsh-skill-office`, skill `office-xlsx` (openpyxl + pandas guidance, `data_only` both modes, never trust cached values) | The sidecar importer follows the same rules: dual load, xlsx only, xlsm/xlsb/encrypted rejected. openpyxl is the one new dependency (D8). |
| Recalculate formulas (plan risk 2: stale cached values, no LibreOffice on box) | `@deepseek-ai/dsh-office-kit` `recalculate()` (native LibreOffice or Node WASM) through tool `office_recalculate` (`@deepseek-ai/dsh-tool-office`) | The importer recalculates a copy, then flags any cell where cached ≠ recalculated (BOQ-A0). The checks sheet is proved the same way. Needs `@deepseek-ai/libreoffice-kit@0.2.3` installed (not on box today). |
| Show cell evidence to the officer | office-kit `renderImages()` (sheet + range → PNG), tool `office_render` | A BOQ citation opens a rendered `Sheet!A1:H20` image in the existing EvidenceViewer, with the cited cell outlined. "Open in new window" works the same as for PDFs. No custom xlsx previewer. |
| Agent answers about BOQ | Saarthi preset + skills (the same as `dpr-checks`) and the `dsh-dpr-extract` plugin with `omitKeys` | New `dpr_boq_*` tools go in the existing plugin, and a new 4-line `boq-checks` skill tells the agent to quote tool numbers verbatim. Ask runs on `dsh --profile headless` as it does today. |
| Long imports | spec 08 jobs (`core.jobs`) and the toolserver (`run_tool()`) | `dpr_boq_import` runs as a job, so the toolserver serves new tools with no change. |

## 4. Design
1. **Source:** a workbook is registered like a PDF (`source_documents.format='xlsx'`, sha256, revision). Its atoms are cells.
2. **Import (B2):** `boq_import.py` loads the workbook twice (formulas and cached values). It detects sheet families (`Abs-*`, `MES*`, `RECAP*`, `TCS Schedule`, structure sheets), finds the header row, skips the column-number row, and keeps LS, non-numeric and add-on rows explicitly. For each amount or total it stores the item plus its cells and formula precedents. If the layout is unknown, it asks for a mapping and never guesses.
3. **Checks (B4, B5):** deterministic Python, registered as `BOQ-*` rule cards and written through `findings.record()`. Every result carries a formula string, its inputs (`Sheet!Cell`, fact id or PDF page) and the computed value.
4. **Evidence (G2):** `validation.evidence_links.cell_id` (migration 0012). The viewer renders the range with office-kit.
5. **Agent (G1):** tools `dpr_boq_import`, `dpr_boq_check`, `dpr_boq_items` and `dpr_boq_findings`. The plugin `omitKeys` setting strips lineage-only fields before they reach the model, and the bridge re-reads full rows for chips.

## 5. Tickets and acceptance criteria
| Ticket | What | Done when (ACs) | Est. |
|---|---|---|---|
| B0 | This spec + ADR-002 (xlsx as a source; openpyxl; office-kit) | Owner signs; D1–D9 answered | 0.5 d |
| B2a | `registry.register_document()`, `import_folder()` and `doc_classify` accept `.xlsx` (and `.pptx` as slides) | AC14.1: R4 registers with `format=xlsx` and `page_count=74` sheets. AC14.2: xlsm is rejected. | 1 d |
| B1 | Migration 0012: `boq.workbooks/cells/items`, `evidence_links.cell_id`, module `BOQ` | AC14.3: migrating up and down passes on a scratch DB. AC14.4: lineage CHECK allows exactly one of fact/chunk/clause/cell. | 1 d |
| B2 | Importer (+ office-kit recalc check, BOQ-A0) | AC14.5: R4 → 131+ priced rows from 18 Abs sheets, every RECAP line and the total, each with a `'Sheet'!Cell` ref. AC14.6: re-importing the same sha does nothing. AC14.7: cached ≠ recalculated is flagged. | 1.5 d |
| B4 | BOQ-L1..L4 length reconciliation against the PDF TCS facts | AC14.8: R4 reproduces F1 (34,723 vs 56,230 m; gaps 116,670–136,100 and 170,823–172,900). AC14.9: L4 lists the sheets that depend on `TCS Schedule`. | 1 d |
| B5 | BOQ-A1..A6 arithmetic | AC14.10: 131/131 items pass qty×rate=amount. AC14.11: RECAP Σ = Total Civil Cost. AC14.12: the Diff check flags row 11. AC14.13: typed constants (C28) and the ROUNDUP digits (C39) are flagged. | 1 d |
| B10 | Findings become observations in the register (spec 10) | AC14.14: F1, F2, F5 and F6 appear with evidence that opens the rendered cell range. | 1 d |
| G1 | `boq-checks` skill (≤6 lines) + preset entry + plugin tool specs | AC14.15: an Ask question about BOQ calls `dpr_boq_*`. AC14.16: every number in the answer equals the tool output exactly (test). | 0.5 d |
| G2 | Viewer: cell evidence through office-kit `renderImages()` | AC14.17: clicking a BOQ chip shows the range image with the cell outlined, and "Open in new window" works. | 1 d |
| G3 | Install `@deepseek-ai/libreoffice-kit` (native, else WASM) on the box | AC14.18: `office_recalculate` on R4 returns an xlsx, and our recalc diff runs. | 0.5 d |
| B13 | pytest per AC on a synthetic workbook built in code, plus independent and security reviews (upload surface) | Every AC passes; no NHAI data in git. | 1 d |
Total: about 11.5 dev-days with G4 (estimate).

## 6. Owner decisions (APPROVED 13 Dec 02:55 IST, as bracketed)
- D1 Layout scope [design for this consultant's R4 layout; other layouts get a column-map JSON, and the UI waits for B3]
- D2 Length reference [the PDF TCS Schedule (126 rows, 56,230 m) is the reference]
- D3 Geometry tolerance [±2%, held as "Review required" until a named engineer agrees; not used in min scope]
- D4 Arithmetic tolerance [₹1 per item; ROUND/ROUNDUP at sheet totals reported separately as rounding]
- D5 Band sources [deferred with B9]
- D6 Severity of F1/F2 [Critical; send F2 to the officer now]
- D7 R0↔R1 matching key [deferred with B12]
- D8 Dependencies [approve openpyxl (MIT) + libreoffice-kit through DSH office-kit; fold COST-01..03 into BOQ-*]
- D9 Timing [build starts after 14 Dec]

## 7. How the numbers are computed (deterministic, two engines)
1. Engine 1 is the sidecar `boq_checks.py`, which the DSH plugin calls as `dpr_boq_check`. It uses Python `Decimal`, its inputs are read from cells, and it involves no LLM.
2. Engine 2 is DSH office-kit `recalculate()`, the LibreOffice formula engine (libreoffice-kit 0.2.3, WASM on the box). It recalculates our checks workbook, in which every check is a live formula over the cited cells. A full recalculation of the consultant workbook traps the WASM engine (`{"error":"unreachable"}`, 13 Dec 2026), so engine 2 does not recalculate R4 itself; on R4 the checks workbook gives 155 numbers compared, 155 agree, 0 mismatches. BOQ-A0 (cached ≠ recalculated on the consultant workbook) waits for a native engine or a fixed WASM build.
3. A result is final only when both engines agree. If they disagree, the result is `Review required` with reason `ENGINE_MISMATCH`.
4. The LLM only calls tools and quotes their output. AC14.16 tests that every number it quotes equals the tool output exactly.
5. Cell pictures (G2) use office-kit `render` on a display copy of the workbook: hidden sheets unhidden (the kit draws the active sheet when the named one is hidden), page-break preview off, and formulas removed so each cell shows its saved value (a saved error such as `#REF!` keeps its text). The WASM engine renders R4 ranges directly in about 10 s; pictures are cached per workbook sha and range.

## 8. UI: a BOQ tab in the Evaluation Centre
- Route: `EVAL_TABS` gains `{id:'boq', label:'BOQ'}`, giving the tab `#/p/<id>/evaluation-centre/boq`. It sits next to By check, By document and By chainage.
- Header: workbook name, revision, sha (short), last run time, recalc proof (two engines agree ✓ / n mismatches), [Re-run checks] and [Add workbook] (import job with progress).
- Four tiles, each linking to its section:
  - Length (34,723 / 56,230 m, Failed)
  - Arithmetic (n/131 items)
  - RECAP total (Passed/Failed)
  - Open observations
- Section **Lengths**: TCS rows, one per row, showing From, To, Length, TCS id, gap or overlap to the previous row, and the PDF row matched. Missing stretches show as red bands on a 116+670→172+900 strip, reusing Corridor styling.
- Section **Items**: a sheet filter (18 Abs sheets) and status chips. Columns: Item, Unit, Qty, Rate, Amount, Recomputed, Δ, Status, and an evidence chip (`Abs-Drain!G14`).
- Section **RECAP**: lines with the consultant value, the referenced cell, the recomputed value, Diff and flags (C28 typed constant, C39 ROUNDUP digits, G11 Diff).
- Evidence: a `Sheet!Cell` chip opens the existing EvidenceViewer with the office-kit render of the range and the cell outlined, plus "↗ Open in new window".
- Cross-links: BOQ-* checks also appear in By check under a new area "Cost (BOQ)", in By document under the workbook, and in Report › Observations and the Letter.
- Empty state: "No cost workbook yet", with an Add workbook button. Screens at 390/768/1440, light and dark, `--sa-*` tokens only.
- New ticket **G4** (1.5 d): BOQ tab + area + route. AC14.19: the tab renders the R4 tiles and sections. AC14.20: a chip opens the cell render. AC14.21: a deep link `?section=items&sheet=Abs-Drain` works.

## 9. Risks
1. There is only one layout sample (R4).
2. office-kit WASM may be slow on a 74-sheet workbook. Mitigation: recalculate on import as a job, and fall back to flagging only.
3. Migration 0012 touches the lineage contract. Mitigation: migration tests, and rebase after 0010/0011.
4. The new upload surface needs a security review (zip bomb, macros).
5. NHAI data stays on the box. Tests use a synthetic workbook.
