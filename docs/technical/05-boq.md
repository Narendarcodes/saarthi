# 05. BOQ engine (Spec 14 cost check)

Code: `plugins/dsh-dpr-extract/sidecar/hyperion_extract/boq.py` (engine 1 and the checks workbook), `tools.py:403-543` (`dpr_boq_*` tools, office-kit glue), `ui/workbench/server/boq.mjs` (HTTP routes). The spec is `docs/specs/14-boq-cost-check.md`.

## 1. Inputs and acceptance

* Only `.xlsx` is accepted. `open_book()` raises for any other suffix, and registration rejects `.xlsm`, `.xlsb`, `.xls`, encrypted files and macro workbooks (`boq.py:70-79`, `registry.py:28-55`).
* The workbook is opened twice with openpyxl: once for formulas (`data_only=False`) and once for cached values (`data_only=True`). The file's SHA-256 is recorded (`boq.py:54-79`).
* The workbook path comes from the `path` argument of `dpr_boq_check` and `dpr_boq_cell` (`tools.py:451-455`, `514-518`). In the workbench, `POST /boq-run` uses `HYPERION_BOQ_WORKBOOK` (`ui/workbench/server/boq.mjs:1-5`).
* Workbook files never enter git. Snapshots live under `HYPERION_BOQ_DIR` (default `~/.saarthi/boq`) (`boq.py:8-9`, `377-392`).

## 2. Workbook parsing

| Part | How it is found | Source |
|---|---|---|
| Abstract sheets | sheet name matches `^(abs\|abs\.)[\s\-.]` (case-insensitive) | `boq.py:21`, `357-360` |
| Header row | first row among the first 12 that names Quantity/Qty, Rate and Amount. It also picks up Description, Unit and Sr/S.No/Item no | `boq.py:83-105` |
| Items | rows below the header. Skips the column-number row (1 2 3 …), blank rows and memo rows below the sheet total. LS (lump sum) = an amount without a quantity | `boq.py:108-156` |
| Sheet totals | rows whose label has "total" or "say" and whose amount column (or the one to its left) holds a `SUM` or `ROUND` formula | `boq.py:128-138` |
| TCS Schedule sheet | rows with numeric From (column B ≥ 1000) and To (column C), length (column D, with its formula) and TCS id (column E) | `boq.py:159-172` |
| RECAP sheet (default `RECAP (EPC)`) | each row with a column C value: label (column B), formula, value, old value (column F), Diff formula (column G). The total is the first line labelled "Total Civil Cost:" | `boq.py:175-191`, `357` |

All numbers go through `D()` into Python `Decimal` (`boq.py:30-39`).

## 3. Checks (engine 1)

Tolerance: `TOL_ARITH = Decimal("1")`, which is ₹1 per item (owner decision D4, 13 Dec 2026). ROUND/ROUNDUP at totals are reported as rounding (`boq.py:27`). Each result is `{check, state, message, formula, inputs[{ref, value}], computed, severity}` (`boq.py:194-196`).

| Check | What | State on failure | Severity | Source |
|---|---|---|---|---|
| BOQ-L1 | Σ(To−From) of workbook TCS rows vs design length (`project.chainage_end − start`). **Exact equality** | Failed | Critical | `boq.py:199-210` |
| BOQ-L2 | Workbook TCS rows vs PDF `tcs.row` facts, row by row (From, To) and by count | Failed | Critical | `boq.py:211-219` |
| BOQ-L3 | Gaps and overlaps of workbook TCS rows against the project extent | Failed | Critical | `boq.py:220-236` |
| BOQ-L4 | Sheets with formulas that reference `'TCS Schedule'` (dependency count) | Review required | Major | `boq.py:240-253`, `362-366` |
| BOQ-A1 | Quantity × Rate = Amount per priced item (±₹1). `#REF!` in qty, rate or amount → Failed. LS or missing → Not evaluated. A typed (non-formula) amount is noted | Failed | Major | `boq.py:256-279` |
| BOQ-A2 | Each sheet's first SUM total = Σ item amounts | Review required | Minor | `boq.py:281-299` |
| BOQ-A3 | No RECAP line formula contains `#REF!` | Failed | Major | `boq.py:315-318` |
| BOQ-A4 | Total Civil Cost = Σ sub-estimates (RECAP rows 4 to total−1) | Failed | Major | `boq.py:303-313` |
| BOQ-A5 | Percentage add-ons `=Xn*p%` recompute from their base | Failed | — | `boq.py:319-333` |
| BOQ-A6 | Diff column is `=C<row>-F<row>` | Review required | Minor | `boq.py:334-343` |
| BOQ-A7 | Flags typed constants (`=1+2*3` with no reference) and ROUNDUP with non-integer digits | Review required | Advisory | `boq.py:344-354` |

The PDF-side references come from `_boq_refs()`: active `tcs.row` facts converted with `chainage_to_m`, plus the project extent from `project.chainage_start/end` (`tools.py:403-419`).

## 4. How `#REF!` and similar breaks are caught
* **Item level:** an item is flagged when the amount formula, the quantity cell or the rate cell (formula view) contains `#REF!`. BOQ-A1 then marks it Failed with "#REF! in quantity, rate or amount" (`boq.py:145`, `260-263`).
* **RECAP level:** any RECAP line whose formula contains `#REF!` fails BOQ-A3 (`boq.py:315-318`).
* **Display:** the render copy keeps a saved error's text (`#REF!`) instead of letting LibreOffice show `#NAME?` (`boq.py:520-524`).
* Other Excel errors (`#DIV/0!`, `#N/A`, `#VALUE!`) are **not** matched explicitly. `D()` returns None for any string that is not a decimal number (`boq.py:30-38`), so an item whose cached quantity, rate or amount is an error becomes `Not evaluated` ("lump sum or missing quantity/rate") rather than Failed (`boq.py:264-265`). That can hide a broken cell. See section 12.

## 5. The two engines

1. **Engine 1, Python `Decimal`**: `boq.run()` computes every check above (`boq.py:357-374`).
2. **Engine 2, DSH office-kit (LibreOffice)**: `build_checks_xlsx()` writes a checks workbook. It holds the cited input values and a **live formula** for each computed number (`boq.py:394-440`). `_dsoffice_recalc()` runs `npx --no-install dsoffice recalculate --input <checks.xlsx> --output <recalc.xlsx>` in `HYPERION_DSOFFICE_DIR`, with a 300 s timeout. `SAARTHI_DSH_NODE` is put first on PATH (`tools.py:435-449`). `read_engine2()` compares item recomputations (sheet `Items`), Σ TCS length (`Lengths!G1`), sheet totals (`SheetTotals`) and Σ sub-estimates (`Recap!E1`), with a tolerance of 0.01 (`boq.py:441-475`).

Combining the engines (`tools.py:457-466`):
* If engine 2 **disagrees** (`agree is False`), every `BOQ-A*` check that was Passed or Failed keeps its original state in `computed.deterministic_outcome` and becomes `Review required [ENGINE_MISMATCH]`.
* If engine 2 **did not run** (no `HYPERION_DSOFFICE_DIR`, or the recalculation failed), `engine2 = {agree: None, error: ...}` and **checks are left as engine 1 computed them**. The module docstring says "a check is final only when both engines agree" (`boq.py:4-5`), but nothing marks single-engine results as provisional. See section 12.

## 6. Cell lineage
* Every item carries `qty_ref`, `rate_ref`, `amount_ref` as `'Sheet'!Cell`, plus `amount_formula`, so a number can always be traced to its cell (`boq.py:41-43`, `146-155`).
* Every check's `inputs[]` lists `{ref, value}` (`boq.py:194-196`).
* `dpr_boq_cell(project, path, ref)` renders a picture of the cell. `cell_window()` picks the range: 4 rows above and below, columns A..H at minimum, at most 60 rows (`boq.py:488-500`). `render_copy()` makes a display copy with hidden sheets made visible, page-break preview off and formulas removed, so the saved `<v>` values show (`boq.py:503-526`). `_render_range()` runs `dsoffice render` (240 s timeout) and caches by workbook SHA plus range (`tools.py:500-511`, `514-535`). `outline_px()` gives the cited cell's box in image pixels (`boq.py:529-533`).
* Workbench: `GET /boq-cell?ref='Sheet'!G12` describes the picture and `GET /boq-cell.png?ref=...` returns it (`ui/workbench/server/boq.mjs:4-5`).

## 7. Storage and tools
* `boq.save(project, snap)` and `boq.load(project)` write and read the snapshot JSON in `store_dir()` (`boq.py:377-392`). **BOQ results are not stored in Postgres**, so they are outside the lineage trigger and the release gate.
* Tools: `dpr_boq_check` (write), `dpr_boq_findings`, `dpr_boq_items` (filters `sheet`, `state`; `limit` 1-500, default 200), `dpr_boq_cell` (`tools.py:451-535`). Ask may call `dpr_boq_findings` and `dpr_boq_items` (`ui/workbench/server/dpr-bridge.mjs:27`).
* Timeouts in the bridge: `BOQ_RUN_TIMEOUT_MS = 600_000` and `BOQ_CELL_TIMEOUT_MS = 300_000` (`boq.mjs:7-10`).
