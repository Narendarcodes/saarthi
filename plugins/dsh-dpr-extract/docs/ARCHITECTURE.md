# SAARTHI DPR Workbench: Architecture (revision 6)

Status: submission revision for NHAI Hackathon 8.0 (7 Dec 2026).
Revision 6 replaces revision 5.1 (kept in git history) with **what was actually built and run** on branch `submission`. Where rev 5.1 described a design that did not run, this document says so. Items not yet verified are listed as open items.

Sources used: rev 5.1 `ARCHITECTURE.md`, `EVALS.md` §3 and §7, `plugins/dsh-dpr-extract/README.md`, `pipeline/README.md`, sidecar code (`hyperion_extract/*.py`), rule cards (`schemas/rules/*.json`), `.github/workflows/hyperion-ci.yml`, and the project session notes of 2026-12-06.

> Naming: the product was renamed Hyperion → SAARTHI on 2026-12-06. Code identifiers, paths and environment variables (`hyperion_extract`, `HYPERION_*`) were intentionally left unchanged.

---

## 0. What changed since revision 5.1

| Topic | Rev 5.1 (design) | As built and run (rev 6) |
|---|---|---|
| GPU extraction engines | Xiaomi OCR-0 (region) for tables, Granite Docling 2B for drawings, on a 16 GB GPU host under a lifecycle manager | The live run used **Docling + Qwen2.5-VL-7B-Instruct** on Kaggle 2× T4 (`EVALS.md` §7). A separate **hybrid notebook** ran Xiaomi OCR-0 KIE + Granite Docling 2B on Colab for Plan & Profile sheets (§4.2). No 16 GB host was used. |
| GPU lifecycle manager | One worker process per model, VRAM release verified | Not hardware-verified (HW-1..3 deferred). GPU work ran in notebooks; outputs are imported locally with `import-live`. |
| Embeddings | EmbeddingGemma 2 | **EmbeddingGemma-300m** (768-d), ungated mirror `unsloth/embeddinggemma-300m` @ bfa3c846, computed on Colab T4 and imported. |
| pdfplumber | table-geometry cross-check | Optional extra `tables` (pdfplumber 0.11.11), **not wired** into the sidecar. Used only in the offline benchmark script. |
| Rules | T2P + TCS modules | T2P (12 cards), TCS (8 cards) and an XDOC cross-document module (2 cards). 22 rule cards in total. |
| Ask sidebar LLM | local LLM, not frozen | Testing used a hosted OpenAI-compatible endpoint (Mistral `mistral-small-latest`); the demo is meant to run a local model (Ollama / llama.cpp) through the same settings. Not yet verified: local-model tool-calling dry run. |

---

## 1. Scope

**In the hackathon build:**
- Local registration and ingestion of a project's DPR documents (reports, technical schedules A–D, TCS schedule and drawings, Plan & Profile).
- Extraction of key facts with page, bbox, source SHA-256 and engine lineage; reconciliation against the PDF text layer.
- Deterministic engineering and consistency rules (T2P, TCS, XDOC) with a release gate.
- Two-corpus RAG (project evidence, standards) on one PostgreSQL + pgvector database, used as a lead, never as evidence for numeric checks.
- A DSH plugin (`dsh-dpr-extract`) exposing `dpr_*` tools, and a reviewer-first web workbench (`ui/workbench`).

**Not claimed:** hardware-verified GPU lifecycle management, a human-confirmed gold set, Qdrant / ColPali / visual retrieval, cloud parsers.

---

## 2. Architecture diagram (as run)

```mermaid
flowchart TB
  classDef cpu fill:#e7f5ff,stroke:#1864ab
  classDef gpu fill:#ffe3e3,stroke:#c92a2a
  classDef store fill:#fff9db,stroke:#e67700
  classDef human fill:#ebfbee,stroke:#2b8a3e
  classDef eval fill:#f1f3f5,stroke:#868e96,stroke-dasharray: 5 5

  subgraph INPUT["Inputs - private, supplied at run time, never in git"]
    DPR["DPR PDFs: reports, Schedules A-D, TCS schedule and drawings, Plan and Profile"]
    STD["Standards PDF, local copy only - IRC:37-2018"]
  end

  subgraph LOCAL["Local machine - CPU, Python sidecar hyperion_extract"]
    REG["register + ingest: SHA-256, doc type, revision"]:::cpu
    TL["Text layer: PyMuPDF tokens with bbox, PDF health checks"]:::cpu
    RT["Page router: page class and engine choice"]:::cpu
    IMP["import-live: re-check every fact against the local text layer"]:::cpu
    RC["Reconcile: verified, ocr_sourced, conflict, unextracted"]:::cpu
    STI["ingest-standard: clause-aware chunks"]:::cpu
    VAL["validate: deterministic rules T2P, TCS, XDOC"]:::cpu
    GATE["gate: lineage contract, leak scan, PASS or FAIL"]:::cpu
    EXP["export-workbench: JSON snapshot, git-ignored"]:::cpu
  end

  subgraph NB["GPU notebooks - Kaggle and Colab, outputs only come back"]
    LIVE["Live run: Docling layout and tables + Qwen2.5-VL-7B targeted facts and drawing reads"]:::gpu
    HYB["Hybrid run, Plan and Profile: Xiaomi OCR-0 KIE + Granite Docling 2B - Granite found 0 regions"]:::gpu
    EMB["EmbeddingGemma-300m, 768-d"]:::gpu
  end

  subgraph PG["PostgreSQL 17 + pgvector - local only"]
    CORE[("core: documents, revisions, runs, artefacts, facts")]:::store
    VALS[("validation: rules, runs, findings, evidence links, reviews")]:::store
    PEC[("Project evidence corpus: tsvector + pgvector")]:::store
    STC[("Standards corpus: clauses, tsvector + pgvector")]:::store
  end

  subgraph SURF["Surfaces"]
    PLG["DSH plugin dsh-dpr-extract: dpr_* tools over the sidecar CLI"]:::cpu
    UI["ui/workbench: Coverage, Checklist, Finding, Register, Letter, Ask sidebar"]:::human
    LLM["OpenAI-compatible LLM: hosted for testing, local for demo"]:::cpu
  end

  JUDGE["Evaluation only: Fable as LLM judge - never part of the pipeline"]:::eval

  DPR --> REG --> TL --> RT
  STD --> STI --> STC
  DPR -. "uploaded privately" .-> LIVE
  DPR -. "uploaded privately" .-> HYB
  LIVE --> IMP
  HYB --> IMP
  EMB --> IMP
  RT --> RC
  IMP --> RC
  RC --> CORE
  CORE --> PEC
  CORE --> VAL
  STC --> VAL
  VAL --> VALS
  VALS --> GATE
  CORE --> GATE
  VALS --> EXP
  CORE --> EXP
  EXP --> UI
  PLG --> CORE
  PLG --> PEC
  PLG --> STC
  PLG --> VALS
  UI <--> PLG
  LLM <--> PLG
  UI -- "accept, modify, reject" --> VALS
  JUDGE -. "scores extraction offline" .-> CORE
```

Legend: blue = CPU on the reviewer's machine, red = GPU notebook work (outputs imported, never live on the reviewer's machine), yellow = storage, green = human review, grey dashed = evaluation only. The diagram was syntax-checked with the Mermaid 11 parser (`mermaid.parse`, flowchart-v2).

---

## 3. DPR pipeline stages

Commands are subcommands of `python -m hyperion_extract.cli` (`sidecar/hyperion_extract/cli.py`): `migrate`, `register`, `ingest-standard`, `load-rules`, `validate`, `search`, `lineage`, `tool`, `doc-path`, `export-workbench`, `embed-backfill`, `replay`, `import-live`, `relabel`, `gate`.

1. **Migrate** – creates the schemas (`schemas/migrations/0001_core.sql` … `0005_xdoc_module.sql`).
2. **Standards** – `ingest-standard <pdf> --source-url … --edition IRC:37-2018` builds clause-aware chunks for the standards corpus. The PDF itself stays local (copyrighted).
3. **Rules** – `load-rules` loads `schemas/rules/*.json` into `validation.rules` (`rules.py`).
4. **Register + ingest** – `register <project> <pdf> <doc_type> --ingest` records SHA-256, document type and revision, then runs the CPU baseline: PyMuPDF text layer with word bboxes and PDF health checks (`textlayer.py`: junk layer, hidden white text, lost superscripts, image-only pages/regions, microtext) and the rule-based page router (`router.py`). Document types used for the reference project: `traffic_report`, `pavement_report`, `main_report`, `schedule_a`…`schedule_d`, `tcs_drawing`, `tcs_schedule`, `plan_profile`.
5. **GPU extraction (optional, offline)** – notebooks in `pipeline/` (§4). Outputs (`facts.jsonl`, `page_classes.jsonl`, `drawings.jsonl`, `vlm_calls.jsonl`, `docling/*.json`, `embeddings.npz`, `run_manifest.json`) are imported with `import-live <project> <run_dir>` (`live_import.py`).
6. **Reconcile** – every fact is re-checked against the registered PDF's text layer (`reconcile.py`): `verified`, `ocr_sourced` (corroborated or not), `conflict` (both values kept), `unextracted`. Hidden-text carriers are never evidence. A value the model read but the page does not print becomes a conflict.
7. **Embeddings** – `embed-backfill` (or imported vectors) fills the evidence and standards corpora.
8. **Validate** – deterministic Python rules write findings with evidence links (`t2p.py`, `tcs.py`, `xdoc.py`, `validators.py`, `applicability.py`, `findings.py`).
9. **Gate** – `gate <project> <outdir>` enforces the lineage contract and a data-leak scan of the repo (`gate.py`); exit 1 on FAIL.
10. **Export** – `export-workbench` writes the snapshot the workbench reads (`ui/workbench/public/data/`, git-ignored).
11. **Review** – the reviewer accepts / modifies / rejects findings in the workbench; reviews are stored in `validation`.

---

## 4. Hybrid extraction as actually run

### 4.1 Live run (the one the findings rest on)
From `EVALS.md` §7: Kaggle 2× T4, **Qwen2.5-VL-7B-Instruct** fp16 + **Docling 2.156.0** + PyMuPDF text layer; embeddings EmbeddingGemma-300m on Colab T4. 592 pages, 254 facts, 139 drawings, 177 VLM calls. Imported with `import-live`, gate PASS, 0 lineage violations. The pipeline code is `pipeline/hyperion_gpu_pipeline.py` (choosing the 7B or 3B VLM by available VRAM) and the Colab notebooks `pipeline/colab/hyperion_colab_A_embeddings.ipynb`, `hyperion_colab_B_extraction.ipynb`.

### 4.2 Hybrid notebook on Plan & Profile (Xiaomi + Granite)
From the 2026-12-06 session notes: a Colab "C" hybrid notebook ran on 5 Plan & Profile sheets.
- **Granite Docling 2B returned 0 regions on every page** (its DocLang output was not parsed), so the facts from this path are Xiaomi OCR-0 KIE plus PyMuPDF boxes.
- 71 facts were imported (47 verified, 24 conflict).
- **This path contributed nothing to the findings**: a control run without it produced identical findings, because no rule reads the Plan & Profile drawing facts yet. A Plan & Profile ↔ Schedule B structure rule is proposed, not built.
- Known defect: the importer labels these facts with engine `qwen2.5-vl` (hard-coded in `sidecar/hyperion_extract/live_import.py` lines 94, 111, 112, 125, 127), so lineage currently names the wrong engine for this path.
- The hybrid notebook (`saarthi_colab_C_drawings_hybrid_v2.ipynb`) is **not in the repository**. Not yet verified: add it or link it. The v2 notebook was not GPU-tested.

### 4.3 What this means
At runtime the working hybrid is **text layer + Docling layout + VLM on hard pages**, with the text layer as the source of truth for values and every model output reconciled against it. Xiaomi OCR-0 and Granite Docling 2B remain candidates from the Phase A benchmark (§8), not the engines behind the current findings.

---

## 5. Plugin design (`plugins/dsh-dpr-extract/plugin`)

- A Cordis plugin for DeepSeek Harness (`src/index.ts`, `name = 'dsh-dpr-extract'`, `inject = ['tools']`), registered as a pnpm workspace member.
- Config: `sidecarDir`, `dsn`, `python`, `timeoutMs`.
- Tools (thin wrappers; every call runs the local Python sidecar `cli tool <dpr_*> <json>` through `src/sidecar.ts`): `dpr_register`, `dpr_ingest`, `dpr_extract_status`, `dpr_facts`, `dpr_evidence_search`, `dpr_standards_search`, `dpr_applicability`, `dpr_validate`, `dpr_findings`, `dpr_review`.
- Principles (from the source header): deterministic Python is authoritative; the model never approves a rule; answers must cite document, revision SHA-256, page, value, rule and clause; anything uncited is UNVERIFIED.
- The sidecar refuses a non-local Postgres DSN unless `HYPERION_ALLOW_REMOTE_DB=1`.
- The workbench Ask sidebar calls the same read-only `dpr_*` tools through a dev-server bridge (`ui/workbench/server/dpr-bridge.mjs`); without an LLM configured it answers with a deterministic router.
- CI: `tsc -b` of the plugin + registration test (blocking), and a plugin → sidecar CLI round trip against a migrated scratch database.
- Not yet verified: rev 5.1 notes the plugin's tool registration was "not yet compiled in DSH" (plugin README); whether the plugin is loaded by the DSH host in the demo build is unconfirmed.

---

## 6. Data model (summary)

One local PostgreSQL 17 database with pgvector, separate schemas:
- `core` – projects, documents, revisions (SHA-256), ingestion runs, page classes, artefacts, facts, evidence chunks + embeddings, embedding models.
- `standards` – editions, clauses, chunks, embeddings.
- `validation` – rules (id + version), applicability, runs, findings, evidence links, reviews, lineage events.
- XDOC module tables (`0005_xdoc_module.sql`).

Lineage contract (rev 5.1 §12a, enforced by the gate): every finding resolves to source document, revision, page, extracted value, rule (id + version) and either a standards clause or the internal-consistency marker.

---

## 7. RAG design

- **Two corpora, one infrastructure**: Project Evidence (`core.evidence_chunks`, project-scoped) and Standards (`standards.chunks`, edition-scoped) in the same database, with separate scopes applied before ranking (rev 5.1 §7.1).
- **Selective indexing**: narrative and section text, optional table descriptors without cell values; numeric facts, table cells and drawings are not embedded — values come from SQL. Standards are chunked one clause per chunk, never mixing editions.
- **Embeddings**: EmbeddingGemma-300m, 768-d; the model id and revision are stored with every vector so different revisions never mix. CI uses a deterministic mock embedder.
- **Hybrid search** (`rag.py`): metadata pre-filter → lexical (`tsvector`) + exact identifiers → dense (pgvector) → Reciprocal Rank Fusion → abstain when nothing clears the floor ("No source found").
- **Query routing**: deterministic first (parameter codes, clause-number patterns); SQL facts for value questions; retrieval is a lead, never evidence for a numeric check.
- As run: 490 of 573 evidence chunks and 245 of 245 standards chunks were embedded. Not yet verified: end-to-end search quality was not tested on the live data.
- Not yet verified: dense floor. The sidecar README documents a default of 0.75 (uncalibrated); the project notes record 0.40 for EmbeddingGemma-300m. Confirm which value the demo uses.
- Not yet verified: importer tags embeddings with `google/embeddinggemma-300m@kaggle-transformers-1` (`live_import.py` line 24) although the vectors came from the unsloth mirror @ bfa3c846.

---

## 8. Evaluation (how numbers were produced)

All numbers below are **AI-reviewed, exploratory, not human-labelled gold**.

- **Reference set**: 20 pages, 473 key facts. The reference was produced by Fable, a frontier multimodal model used **only as an evaluation judge / reference reader**. Fable never runs inside Saarthi. Its verdicts are cross-checked by deterministic tests (text-layer presence, arithmetic self-consistency, cross-document rules).
- **Phase A engine benchmark** (same reference): best non-generative text-layer baseline 95.6% key-fact accuracy; Xiaomi OCR-0 region 82.9% (0 wrong values); **Granite Docling 2B 81.7% on TCS drawings**. Not yet verified: the 81.7% and 82.9% figures come from project notes and are not in the committed `EVALS.md`; add the source table or drop them.
- **Live run** (`EVALS.md` §7.3): scalar facts precision 92.9% / recall 87.5% / accuracy 81.2% on 16 facts; TCS schedule cells 504/504; text-layer verification 253/254 facts.
- **Human review** is set up (`docs/HUMAN-REVIEW.md`) but not done; until it is, the reference is "candidate gold".

---

## 9. Validation rules

22 rule cards in `plugins/dsh-dpr-extract/schemas/rules/`:
- **T2P-01 … T2P-12** – Traffic report ↔ Pavement design consistency and IRC:37-2018 checks (VDF, LDF, count location, growth rates, design traffic, cumulative MSA, survey dates, applicability, design period).
- **TCS-01 … TCS-06, TCS-08** – TCS schedule integrity (parsing, lengths, order, duplicates, gaps/overlaps, drawing register, page continuation).
- **TCS-C7, XDOC-01, XDOC-02** – cross-document rules, owner-approved 2026-12-05 23:31 IST. XDOC-01 uses Schedule B as the reference document (`xdoc.py`, `REFERENCE_DOC = "schedule_b"`).

Rule logic lives in Python (`t2p.py`, `tcs.py`, `xdoc.py`, `validators.py`); cards carry id, version, inputs, method, severity and approval. Not yet verified: owner-approval status of the T2P and TCS cards (their JSON has no `approved_by_owner` field).

---

## 10. Known limitations

- GPU engines ran in notebooks, not under the designed lifecycle manager; no VRAM-release claims.
- Granite Docling 2B parse failure (0 regions) in the hybrid notebook; the hybrid path does not feed any rule.
- Engine label and embedding tag hard-coded in the importer (§4.2, §7).
- Extraction gaps listed in `EVALS.md` §7.3 (some fields missing or in the wrong field; structure row lists extracted as summary counts only).
- TCS-C7 currently produces many findings from header-row parse noise (see `docs/FINDINGS.md`).
- `ops/reset-db.sh` is written for one development sandbox (hard-coded paths) and is not yet a portable script.
- PyMuPDF is AGPL-3.0; acceptance is an open owner decision.
