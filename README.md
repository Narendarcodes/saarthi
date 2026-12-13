<p align="center"><img src="docs/brand/saarthi-logo.png" alt="SAARTHI" width="480"></p>

# Saarthi — a sovereign, on-premise review workbench for National Highway DPRs

**Evidence-first review of highway Detailed Project Reports (DPRs) for NHAI officers.**
Built by Golla Narendar for the NHAI Innovation Hackathon 8.0.

Saarthi reads a project's DPR documents on the reviewer's own machine. It extracts the key engineering facts with their page and position, runs deterministic consistency and standards checks, and shows every finding with its evidence (document · revision · page · value · rule) so a human can accept, modify or reject it. It is a review workbench, not a chatbot. The assistant sits in a sidebar and answers only from cited tool results.

---

## Demo video

[![Saarthi demo video: click to play](https://img.youtube.com/vi/CSEthDCPwQA/maxresdefault.jpg)](https://youtu.be/CSEthDCPwQA)

▶ **[Play the demo on YouTube](https://youtu.be/CSEthDCPwQA)** (6:53)

| Time | Chapter |
|---|---|
| 0:00 | Title |
| 0:25 | Architecture |
| 1:12 | Hybrid pipeline and evaluation |
| 2:00 | Project home |
| 2:12 | Overview |
| 2:47 | Coverage |
| 3:04 | Drawings |
| 3:42 | BOQ |
| 4:19 | Findings |
| 4:59 | Corridor |
| 5:11 | Audit, register and observation letter |
| 5:37 | Knowledge base and models |
| 5:57 | Ask Saarthi |
| 6:32 | Recap |

---

## The problem

A highway DPR is not one document. A single project ships a main report, traffic survey and pavement design reports, Technical Schedules A to D, a typical cross-section (TCS) schedule and drawings, plan and profile sheets and a BOQ workbook. Together they run to hundreds of pages (592 pages for the reference project below). The same number, such as the count of box culverts or the vehicle damage factor for a vehicle class, appears in several of them. When those copies disagree, the error flows into design, cost and the contract.

Today a reviewer finds these disagreements by hand, page by page, under time pressure. General-purpose AI chat tools do not solve this. They send confidential project documents to someone else's servers, they can invent numbers, and they rarely say exactly where a value came from.

## What is new in Saarthi

- **Sovereign and on-premise.** Documents never leave the reviewer's machine. The database, the rules, the workbench and the search index all run locally. Every model in the pipeline can run locally, and all of them are open-weight (Qwen2.5-VL, Docling, EmbeddingGemma).
- **The language model never calculates.** Every figure comes from deterministic Python: rule engines (T2P, TCS, XDOC) and calculators (BOQ totals, chainage arithmetic, structure counts). Models only read pages, locate tables and explain results. A model never approves a rule.
- **The text layer is the source of truth.** Every value a model reads is reconciled against the PDF's own text layer on the cited page: verified, OCR-sourced, conflict or unextracted. Anything without a source is shown as UNVERIFIED.
- **Full lineage on every finding.** Document, revision SHA-256, page, bounding box, extracted value, rule id and version. A release gate blocks any finding that lacks it.
- **Both sides of every disagreement.** A finding shows the report page and the Schedule or IRC page side by side, so the reviewer judges with the evidence open.

---

## Architecture

```mermaid
flowchart LR
  IN["DPR documents<br/>reports · schedules A–D · TCS · drawings · BOQ<br/>(stay on the reviewer's machine)"]

  subgraph EXTRACT["Extraction (local)"]
    TL["PyMuPDF text layer<br/>words + coordinates, PDF health checks"]
    DL["Docling<br/>layout + tables"]
    VLM["Qwen2.5-VL<br/>only on hard pages and drawings"]
  end

  REC["Facts + reconcile<br/>page · bbox · SHA-256<br/>verified / conflict / unextracted"]
  DB[("PostgreSQL + pgvector<br/>facts · findings · evidence<br/>EmbeddingGemma-300m vectors")]
  RULES["Rules engine<br/>T2P · TCS · XDOC"]
  CALC["Deterministic calculators<br/>BOQ totals · chainage · counts"]
  WB["Reviewer workbench<br/>accept / modify / reject"]
  ASK["Ask Saarthi<br/>read-only dpr_* tools<br/>cited answers"]

  IN --> TL --> REC
  IN --> DL --> REC
  IN -.-> VLM --> REC
  REC --> DB
  DB --> RULES --> DB
  DB --> CALC --> DB
  DB --> WB
  WB <--> ASK
  ASK -- "read only" --> DB
  WB -- "review decisions" --> DB
```

**Pipeline stages** (subcommands of `python -m hyperion_extract.cli`):

1. **Register** each document: SHA-256, type, revision.
2. **Text layer** with word coordinates and PDF health checks (PyMuPDF): hidden white text, junk layers, lost superscripts, image-only pages.
3. **Route** pages by class (report, table/schedule, drawing, …).
4. **Extract** hard pages and drawings with open-weight models (Docling + Qwen2.5-VL), then **import** the outputs.
5. **Reconcile** every fact against the local text layer.
6. **Index** narrative evidence and standards clauses for cited search (PostgreSQL + pgvector, EmbeddingGemma-300m; hybrid lexical + dense search that abstains with "No source found").
7. **Validate** with 23 rule cards: Traffic ↔ Pavement (T2P-01…12), TCS schedule integrity (TCS-01…06, TCS-08), cross-document (TCS-C7, XDOC-01, XDOC-02, XDOC-SCH-01).
8. **Gate**: every finding must carry full lineage; the repository is scanned for project data files.
9. **Review** in the workbench.

Design of record: [plugins/dsh-dpr-extract/docs/ARCHITECTURE.md](plugins/dsh-dpr-extract/docs/ARCHITECTURE.md) · Evaluation: [plugins/dsh-dpr-extract/docs/EVALS.md](plugins/dsh-dpr-extract/docs/EVALS.md) · Preliminary findings: [docs/FINDINGS.md](docs/FINDINGS.md) · Screen guide: [plugins/dsh-dpr-extract/docs/UI-GUIDE.md](plugins/dsh-dpr-extract/docs/UI-GUIDE.md)

---

## Features

| Screen | What the reviewer gets |
|---|---|
| **Overview** | Project facts (length, chainage, structures, traffic, pavement) each with its source document and page. |
| **Coverage map** | Which documents have automated checks and which are listed for manual review. |
| **Drawings / TCS schedule** | The TCS schedule as rows (from, to, length, TCS type) with chainage continuity and length arithmetic checked row by row. |
| **BOQ** | BOQ workbook totals recomputed by deterministic calculators and verified twice. |
| **Findings** | Every check with both sides: the report value and page on one side, the Schedule or IRC page on the other; Failed, Passed, Inconclusive and Not evaluated. |
| **Corridor** | A chainage timeline with one track per document; findings and structures sit at their chainage, and the open finding is highlighted. |
| **Audit, register and observation letter** | An audit trail of review decisions, an observation register, and a formal observation letter built from the stored findings: a model may draft the narrative, but every value, page and clause in the letter is copied from stored data. |
| **Knowledge base** | IRC standards ingested clause by clause (IRC:37-2018 in the demo, 105 clauses), edition-scoped so editions never mix. |
| **Ask Saarthi** | Questions answered from the read-only `dpr_*` tools. Each answer lists its Sources; clicking one opens the source PDF at the cited page. Without a model configured, Ask still works through a deterministic router. |

---

## Evaluation

Live run on the reference project NH-753B, **6 December 2026**. Full method and caveats: [EVALS.md §7](plugins/dsh-dpr-extract/docs/EVALS.md).

- **Run:** 592 pages, 254 facts, 139 drawings. Open-weight models only: Qwen2.5-VL-7B-Instruct + Docling + PyMuPDF text layer; EmbeddingGemma-300m embeddings. The GPU stage ran as a batch on a hosted 2× T4 notebook; the import, rules and review ran locally. Release gate PASS, 0 lineage violations.

| Check | Scope | Result |
|---|---|---|
| TCS schedule cells vs reference | 126 rows × 4 cells | **504 / 504 correct (100%)** |
| Text-layer verification | 254 facts | **253 / 254 (99.6%)** found on the cited page |
| All field checks | 520 | **accuracy 99.4%** (precision 99.8%, recall 99.6%) |
| Scalar facts vs reference | 16 facts (VDF, LDF, count locations) | 13 correct, 1 wrong, 2 missing: **accuracy 81.2%** (precision 92.9%, recall 87.5%) |
| TCS arithmetic (no reference needed) | 126 rows | Length = To − From 126/126; chainage continuous 125/125 links |

**How to read these numbers.** The reference set was **AI-reviewed**: a separate frontier model, used only as an evaluation judge and never part of Saarthi, read the page images directly. Every figure is **cross-checked by deterministic tests** (text-layer presence on the cited page, arithmetic, cross-document rules), so the AI reviewer is never the sole judge. **Human sign-off on the reference is pending** ([HUMAN-REVIEW.md](plugins/dsh-dpr-extract/docs/HUMAN-REVIEW.md)); until then these figures are preliminary. The scalar-fact sample is small, and its gaps are listed in EVALS.md §7.3.

---

## Sample outputs with source references

Real findings from the demo database for NH-753B (`saarthi_demo`, read through the `dpr_findings` tool). Every value below is copied as printed in the source PDF; page numbers are PDF pages. **All findings are engine output, open for review and pending expert verification. They are not conclusions about the DPR.**

| # | Rule | Source A (document · page · value) | Source B (document · page · value) | Status |
|---|---|---|---|---|
| 1 | **XDOC-SCH-01** Box Culvert | Draft DPR Main Report (R1), Table 6-8, p. 32: **95 Nos.** | Schedule B, para 7.7, p. 44: **92** | **Failed** (severity Major) |
| 2 | **XDOC-SCH-01** Major Bridge | Draft DPR Main Report (R1), Table 6-8, p. 32: **06 Nos.** | Schedule B, para 7.7, p. 44: **05** | **Failed** (Major) |
| 3 | **XDOC-SCH-01** Pedestrian Underpass (PUP) | Draft DPR Main Report (R1), Table 6-8, p. 32: **11 Nos.** | Schedule B, para 7.7, p. 45: **12** | **Failed** (Major) |
| 4 | **T2P-01** VDF, LCV and Bus | Traffic Survey Report, p. 134 (printed 79): LCV **6.528**, Bus **0.017** | Pavement Design Report, p. 15 (printed 14): LCV **0.017**, Bus **6.528** | **Failed** ×2 (the two values appear swapped between the reports) |
| 5 | **T2P-01 / T2P-02** VDF 2-axle, multi-axle; LDF | Traffic Survey Report: 2-axle **2.009**, multi **7.294** (p. 134); LDF **0.75** (p. 154) | Pavement Design Report: 2-axle **2.009**, multi **7.294** (p. 15); LDF **0.75** (p. 21) | **Passed** |
| 6 | **TCS-01…04, TCS-08** TCS schedule integrity | TCS Schedule NH-753B (02-09-2026), p. 1, row 1: **116+670 → 117+240, length 570, TCS-1** | same document, p. 5, row 126: **172+800 → 172+900, length 100, TCS-7B** | **Passed** (126 rows: parse, length = To − From, order, no duplicates, serials contiguous) |

In the same run XDOC-SCH-01 passed five structure types (Flyover 02, VUP 07, LVUP 12, Pipe Culvert 22, FOB 02) and failed two more (Minor Bridge 30 vs 26; Canal Syphon listed in Schedule B as 02 with no row in Table 6-8).

**An honest counter-example.** T2P-03 compares the count location in the Traffic report (p. 154: "Sagbara") with a value from the Pavement report (p. 21: "25.55"). That is an extraction error (an MSA number read into a location field), not a DPR issue. It is listed as a known gap in EVALS.md §7.3. This is why every finding needs a reviewer's decision.

Each finding in the workbench also carries the revision SHA-256 of both documents, the bounding box of each value and the engine that read it (for example `pymupdf-find_tables` for the structure tables, Qwen2.5-VL for the VDF table).

---

## Quick start (local)

### Prerequisites
- PostgreSQL 17 with the pgvector extension (CI uses the `pgvector/pgvector:pg17` image)
- Python 3.10+ (CI uses 3.11)
- Node.js 24 and npm (workbench); pnpm 10+ for the DSH plugin and runtime
- Your own copies of the project PDFs and of the standards PDF (not distributed here)

### 1. Database
```bash
docker run -d --name saarthi-pg -e POSTGRES_PASSWORD=change-me -p 127.0.0.1:5432:5432 pgvector/pgvector:pg17
createdb -h 127.0.0.1 -U postgres saarthi
psql -h 127.0.0.1 -U postgres -d saarthi -c "create extension if not exists vector"
export HYPERION_DSN="host=127.0.0.1 user=postgres password=change-me dbname=saarthi"   # non-local hosts are refused
```

### 2. Sidecar
```bash
cd plugins/dsh-dpr-extract/sidecar
python -m pip install -e '.[test]'          # add ,embed for real EmbeddingGemma on CPU
python -m pytest -q                          # synthetic fixtures only
C="python -m hyperion_extract.cli"
$C migrate
$C ingest-standard /path/to/IRC37-2018.pdf --source-url <where you obtained it> --edition IRC:37-2018
$C load-rules
$C register <PROJECT> "/path/to/Traffic Survey Report.pdf" traffic_report --ingest
#   repeat for: pavement_report, main_report, schedule_a, schedule_b, schedule_c,
#   schedule_d, tcs_drawing, tcs_schedule, plan_profile
$C import-live <PROJECT> /path/to/gpu-run-output      # optional: outputs of the local GPU stage
$C embed-backfill                                     # optional: needs HYPERION_EMBED_MODEL
$C validate <PROJECT>
$C gate <PROJECT> /tmp/saarthi-gate --repo-root ../../..
$C export-workbench <PROJECT> ../../../ui/workbench/public/data/hyperion-workbench.json   # git-ignored
```
To start over, drop and recreate the database and run the steps again (a partial re-validate duplicates findings).
`ops/reset-db.sh` automates this but is written for one development environment. It is not yet portable; follow the manual steps above.

### 3. Workbench
```bash
cd ui/workbench
npm ci
HYPERION_SIDECAR_DIR=../../plugins/dsh-dpr-extract/sidecar HYPERION_PROJECT=<PROJECT> \
HYPERION_STD_EDITION=IRC:37-2018 npm run dev          # http://127.0.0.1:5180
```
Run it in a shell where `HYPERION_DSN` is exported: the bridge starts the sidecar, which reads the database from that variable.

The Ask sidebar works without a model (deterministic routing over the read-only `dpr_*` tools). To use a language model, point `HYPERION_LLM_BASE_URL` and `HYPERION_LLM_MODEL` at any OpenAI-compatible server running an open-weight model on your machine, for example a local Ollama at `http://127.0.0.1:11434/v1`.

### GPU extraction (optional)
`plugins/dsh-dpr-extract/pipeline/` holds the GPU extraction stage (open-weight models on a local GPU). Import its output folder with `import-live`.

### Tests
```bash
cd plugins/dsh-dpr-extract/sidecar && python -m pytest -q   # needs HYPERION_TEST_DSN for the database tests
cd ui/workbench && npm test
```

---

## Repository layout

| Path | What it is |
|---|---|
| `plugins/dsh-dpr-extract/sidecar/` | Python sidecar `hyperion_extract`: ingestion, text layer, router, reconciliation, RAG, rules, calculators, locator, gate, CLI |
| `plugins/dsh-dpr-extract/sidecar/eval/` | Locator evaluation (`locator_eval.py`) and its hand-checked ground truth |
| `plugins/dsh-dpr-extract/plugin/` | DSH (Cordis) plugin exposing the `dpr_*` tools |
| `plugins/dsh-dpr-extract/schemas/` | SQL migrations and rule cards (`rules/*.json`) |
| `plugins/dsh-dpr-extract/pipeline/` | Local GPU extraction stage |
| `plugins/dsh-dpr-extract/docs/` | Design of record, evaluation, CI gates, human-review protocol, UI guide |
| `ui/workbench/` | Reviewer workbench (React 19 + Vite + TypeScript, own npm lockfile) |
| `docs/specs/` | Screen-by-screen specifications of the workbench |
| `.github/workflows/hyperion-ci.yml` | Saarthi CI (Node static + plugin, Python SDK, sidecar on Postgres 17 + pgvector) |
| everything else (`apps/`, `packages/`, `vendor/`, `python/`, …) | Agent runtime Saarthi builds on (MIT; see [NOTICE](NOTICE)) |

Code identifiers keep the earlier project name (`hyperion_extract`, `HYPERION_*`) on purpose. Project data from NHAI never enters this repository.

---

## Limitations and roadmap

- **Testing is not complete.** All findings are engine output pending expert verification. Human sign-off on the evaluation reference is pending.
- **Coverage.** In the demo project, 12 documents have no automated check yet; the coverage map lists them for manual review.
- **One reference project.** The rules and locators have been run on NH-753B only. A held-out DPR is needed to show the same results on a second project.
- **Extraction gaps** (EVALS.md §7.3): one VDF class and one count location are missing; one MSA value lands in the wrong field; some structure lists are read as summary counts only.
- **GPU stage** runs as a batch step; the designed per-model lifecycle manager is not yet hardware-verified. The experimental drawing path does not feed any rule yet.
- **Roadmap:** table locators for the remaining rule families, a DPR-internal consistency rule (for example Table 14-1 vs Table 6-8), a Plan & Profile ↔ Schedule B structure rule, and per-engine labelling of imported facts.

---

## Credits

- Agent runtime and Cordis framework (MIT): licence notices in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- PyMuPDF, Docling, Qwen2.5-VL, EmbeddingGemma, PostgreSQL and pgvector: used under their own licences; models are downloaded at run time, not redistributed.
- SAARTHI logo and mark: the owner's own artwork, used as given.
- Built by Golla Narendar for the NHAI Innovation Hackathon 8.0.

## Licence

MIT — see [LICENSE](LICENSE). Project data from NHAI and IRC/MoRTH standards texts are not part of this repository and are not covered by this licence.
