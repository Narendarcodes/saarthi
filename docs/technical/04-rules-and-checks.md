# 04. Rules engine and checks

Code: `plugins/dsh-dpr-extract/sidecar/hyperion_extract/` (`t2p.py`, `tcs.py`, `xdoc.py`, `validators.py`, `applicability.py`, `findings.py`, `rules.py`), rule cards in `plugins/dsh-dpr-extract/schemas/rules/*.json`, and UI mapping in `ui/workbench/src/review/`.

## 1. How a check is defined

A check has two parts:

1. **A rule card**, a JSON file in `schemas/rules/`, with `id`, `version`, `module`, `title`, `code_ref` (the Python function), `internal_consistency`, and for clause rules `standard_id`, `edition`, `clause_no` and `evidence_phrases` (for example `schemas/rules/T2P-01.json:1-13`).
2. **Python code** in `t2p.py`, `tcs.py` or `xdoc.py` that reads facts from `core.fact_current` and calls `findings.record(...)`.

`load_cards()` (`rules.py:22-48`) loads every card into `validation.rules`. A card that is **not** internal-consistency must resolve to a clause of the pinned edition in the Standards Corpus, and every `evidence_phrase` must appear verbatim (whitespace-normalised, lower-cased) in that clause's text, or loading raises. So "no threshold or formula can enter the system without a source" (`rules.py:1-6`, `27-39`). Every card loads as `pending_expert_verification`. Only `approve()` or the KB rule review sets `expert_confirmed` with a reviewer name (`rules.py:51-55`, `kb_import.py:154-177`).

`findings.record()` (`findings.py:16-46`):
* Refuses an unknown rule (`KeyError`).
* If the rule is clause-derived, not yet `expert_confirmed`, and the computed state is `Passed` or `Failed`, it saves the state as `computed.deterministic_outcome`, sets the state to **`Review required`**, and appends `[rule pending expert verification]` to the message (`findings.py:22-25`).
* With no input facts, the state is `Not evaluated`, a run row is written, and no finding is created (`findings.py:26-34`).
* Otherwise it writes the finding, one `evidence_links` row per fact (role `lhs` for the first and `input` for the rest), a `clause` link when the rule has one, up to 3 `retrieval` links, and a lineage event (`findings.py:35-46`).
* Severity map: Failed → error. Review required and Inconclusive → warning. Not evaluated, Not applicable and Passed → info (`findings.py:12-13`).

## 2. Running checks

* CLI: `python -m hyperion_extract.cli validate <project> [--coverage FROM TO]` runs `t2p.run + tcs.run + xdoc.run` and prints counts by state (`cli.py:92-96`).
* Tool: `dpr_validate` requires the project setup to be complete (`project_setup.require_complete`), marks **every** live validation run of the project as superseded, re-runs **`t2p.run + tcs.run` only**, and carries forward non-open officer decisions whose `(rule_id, rule_version, message)` is unchanged (`tools.py:101-122`). See section 12 for the XDOC gap this creates.

## 3. Check families and rules

### 3.1 Traffic → pavement (module T2P, `t2p.py`)

| Rule | What | Logic | Source |
|---|---|---|---|
| T2P-01 | VDF per vehicle class, traffic vs pavement report | `traffic.vdf.*` vs `pavement.vdf.*`, numeric normalised equality; a value in only one report → Inconclusive | `t2p.py:21-45` |
| T2P-02 | LDF consistent | `traffic.ldf` vs `pavement.ldf` | `t2p.py:46` |
| T2P-03 | Count location | text comparison | `t2p.py:47` |
| T2P-04 | Growth rates | numeric | `t2p.py:48` |
| T2P-07 | Survey dates | text | `t2p.py:49` |
| T2P-05 | Design MSA recomputed from the report's own formula | needs `traffic.msa_formula, A, D, F, r, n` + `pavement.design_msa`; formula must normalise to one of 3 recognised forms; `365·A·D·F·((1+r)^n−1)/r / 1e6`; pass if within **0.5%** | `t2p.py:66-82` |
| T2P-06 | Cumulative MSA = running sum | per year; tolerance **0.01**; resyncs after a failure | `t2p.py:85-102` |
| T2P-08 | IRC:37-2018 applicability (cl. 2.1) | `applicability.resolve_irc37` (below); state is Review required unless NOT_EVALUATED | `t2p.py:52-56`, `applicability.py:23-58` |
| T2P-09 | LDF vs cl. 4.5.1 table for the carriageway type | table from the card; exact match | `t2p.py:105-117` |
| T2P-10 | Growth ≥ 5% (cl. 4.2.2) | fractions under 1 are converted to percent | `t2p.py:118-126` |
| T2P-11 | Design period vs 20 years (cl. 4.3.1, advisory) | NH/SH/urban under 20 → Review required | `t2p.py:127-133` |
| T2P-12 | A = P(1+r)^x (eq 4.6) | pass if within **1%**; **no record is written when inputs are missing** | `t2p.py:134-142` |

If applicability is `NOT_EVALUATED` or the project is outside scope, T2P-09 to T2P-12 are recorded as `Not evaluated` (`t2p.py:57-61`).

**Applicability** (`applicability.py:1-58`): inputs `project.pavement_type`, `project.work_type` and `pavement.design_msa`. A missing input gives NOT_EVALUATED. The project is inside scope if the pavement is flexible, the work is new or reconstruction, and MSA is at least 2. Outside scope gives NEEDS_REVIEW with the reason (IRC:SP:72, IRC:115/81). Inside scope gives MATCHED only if T2P-08 is `expert_confirmed`, else NEEDS_REVIEW. Every call inserts a `project_applicability` row.

### 3.2 Cross-sections (module TCS, `tcs.py` + `validators.py`)

Input: `tcs.row` facts (`{sr, from, to, length, tcs_id}`) (`xdoc.py:5`, `tcs.py:12-18`).

| Rule | Check | Source |
|---|---|---|
| TCS-01 | From/To parse, From < To | `tcs.py:28-33` via `validators.check_chainage_lengths(..., tol_m=0.0)` |
| TCS-02 | Stated length = To − From (**tolerance 0.0 m** in `tcs.run`; the validator default is 0.5) | `tcs.py:28`, `validators.py:38` |
| TCS-03 | Rows ordered by chainage → Review required | `tcs.py:34-37` |
| TCS-04 | Duplicate serials or identical rows | `tcs.py:40-41`, `validators.py:124` |
| TCS-05 | Gaps and overlaps vs expected coverage (`--coverage`) | `tcs.py:42`, `57-71` |
| TCS-06 | Every TCS id is in the drawing register (`tcs.drawing` facts); no register → Inconclusive | `tcs.py:43-48` |
| TCS-08 | Serial numbers contiguous across page breaks | `tcs.py:49-53` |

With no TCS rows, all seven are `Not evaluated` (`tcs.py:22-23`). There is no TCS-07 card (`schemas/rules/` lists TCS-01 to 06, 08 and C7).

### 3.3 Corridor and chainage, structures (module XDOC + TCS-C7, `xdoc.py`)

| Rule | Check | Source |
|---|---|---|
| TCS-C7 | Any table row that cites a TCS id (`xdoc.tcs_ref_row`) matches a TCS schedule row or a contiguous run of rows | `xdoc.py:49-86` |
| XDOC-01 | Structure totals per type agree with the reference document **`schedule_b`** | `xdoc.py:25`, `89-114` |
| XDOC-02 | A summary count equals the number of rows it summarises | `xdoc.py:117-134` |

These need `xdoc.*` facts, which come from replay maps (`xdoc.py:3-14`).

The front end also shows **proposed corridor checks** (`TCS-C*`) from `public/data/corridor.json`, written by `ui/workbench/scripts/extract_corridor.py` (`ui/workbench/src/review/areas.ts:1-5`). They are labelled proposed and are not stored in Postgres.

### 3.4 BOQ
BOQ checks (`BOQ-L1..L4`, `BOQ-A1..A7`) are not `validation.rules` rows. They live in the BOQ snapshot. See section 05.

### 3.5 Validators library (`validators.py`)
Pure functions that return `Finding(check, severity, message, evidence)`: `check_chainage_lengths` (tol 0.5 m), `check_total` (tol 0.5), `check_row_total`, `check_cumulative` (tol 0.02), `check_year_ranges`, `check_required_fields`, `check_duplicate_rows`, `check_vdf_consistency` (cross-chapter swap), `check_title_vs_drawing`, `check_structure_labels` (radius 0.03) (`validators.py:17-193`).

### 3.6 Dynamic IRC requirements ("IRC checks" screen)
Requirement specs (`schemas/requirements/IRC37-2018.json`) have a kind (limit, lookup, conditional, formula, judgement, reference, explanatory) and a strength (shall, should, may, recommended, none). They are evaluated in code. A failed `shall` gives `Failed`, a failed non-`shall` gives `Deviation` (`dynreq.py:27-31`, `96-156`). Expert decisions are recorded through `dpr_requirement_review` (`tools.py:258-299`).

## 4. Statuses

### 4.1 Engine states (database)
`Passed`, `Failed`, `Review required`, `Inconclusive`, `Not applicable`, `Not evaluated` (`0003_validation.sql:29`). Officer review status: `open`, `accepted`, `modified`, `rejected` (`0003_validation.sql:36`).

### 4.2 UI results (four words)
`resultOf()` maps engine states to the four results the officer sees (`ui/workbench/src/review/areas.ts:28-38`):

| UI result | Engine states |
|---|---|
| **Failed** | FAIL, FAILED, MISMATCH, VIOLATION |
| **Needs review** | REVIEW, NEEDS_REVIEW, REVIEW_REQUIRED, WARNING |
| **Passed** | PASS, PASSED, MATCHED, OK |
| **Couldn't confirm** | everything else (Inconclusive, Not evaluated, Not applicable, …) |

The Ask answer registry and Ask log use the same words (`src/ask/answerRegistry.tsx:40-41`, `src/ask/askLog.ts:15-16`). Dashboard "open" counts are Failed + Needs review (`src/ask/toolAnswer.ts:45-46`).

### 4.3 Areas
`categoryOf(rule_id)` is a fixed prefix map: `T2P-` → Traffic → Pavement. `TCS-C<n>` → Corridor & chainage. `TCS-` → Cross-sections. Everything else (XDOC, BOQ) → Other (`areas.ts:12-27`).

## 5. Coverage map
Rows are the RFP volumes and EPC Schedules A to H. Columns are six families: Completeness, Cross-doc, Code, Chainage, Qty/cost, Land/clearances (`ui/workbench/src/review/coverage.ts:1-31`). Area → family: traffic-pavement → cross-doc, cross-sections → chainage, corridor → chainage, other → none. An `other` check counts as Cross-doc only when its evidence spans two or more documents, else it is listed as "checked, family not set" (`coverage.ts:9-11`, `33-38`, `81-90`). A check's row is chosen by matching its evidence documents' names (`coverage.ts:8`).

## 6. MoRTH checklist
`ui/workbench/src/review/morthChecklist.ts` holds MoRTH DPR checklist items as data, generated from the text layer of MoRTH circular 130.247 (RW/NH-33044/29/2021-S&R(P&B), 29 Sep 2025), Stage 4 (printed pp. 209-216) and Stage 5 (printed p. 217). It says "do not hand-edit item text" (`morthChecklist.ts:1-12`). Items are `{id, stage, volume, no, item, heading}`. How the checklist screen marks items covered: **UNVERIFIED** (the screen component was not read).
