# SAARTHI DPR Workbench: Architecture (revision 6)

Status: design as submitted for the NHAI Innovation Hackathon 8.0 (7 December 2026). **Testing is not complete.** Everything in §8 and §10 is preliminary and is not a final result. Revision 6 replaces revision 5.1, which is kept in git history.

> Naming: the product was renamed Hyperion → SAARTHI on 2026-12-06. Code identifiers, paths and environment variables (`hyperion_extract`, `HYPERION_*`) were intentionally left unchanged.

---

## 1. Scope

**In the hackathon build:**
- Local registration and ingestion of a project's DPR documents (reports, technical schedules A–D, TCS schedule and drawings, Plan & Profile).
- Extraction of key facts with page, bbox, source SHA-256 and engine lineage; reconciliation against the PDF text layer.
- Deterministic engineering and consistency rules (T2P, TCS, XDOC) with a release gate.
- Two-corpus RAG (project evidence, standards) on one PostgreSQL + pgvector database, used as a lead, never as evidence for numeric checks.
- A DSH plugin (`dsh-dpr-extract`) exposing `dpr_*` tools, and a reviewer-first web workbench (`ui/workbench`).

**Not claimed:** completed end-to-end testing, hardware-verified GPU lifecycle management, a human-confirmed gold set, Qdrant / ColPali / visual retrieval, cloud parsers.

---

## 2. Architecture diagram

```mermaid
flowchart LR
  classDef cpu fill:#e7f5ff,stroke:#1864ab
  classDef gpu fill:#ffe3e3,stroke:#c92a2a
  classDef store fill:#fff9db,stroke:#e67700
  classDef human fill:#ebfbee,stroke:#2b8a3e

  IN["DPR PDFs + Standards<br/>private, never in git"]

  subgraph GPU["Optional GPU notebooks"]
    EXT["Layout, table and drawing extraction<br/>(VLM / OCR plugins)"]:::gpu
    EMB["Embeddings"]:::gpu
  end

  subgraph LOCAL["Local sidecar (CPU)"]
    ING["Ingest + text layer"]:::cpu
    REC["Import + reconcile facts"]:::cpu
    VAL["Validation rules"]:::cpu
    GATE["Lineage gate"]:::cpu
  end

  DB[("PostgreSQL + pgvector<br/>facts, findings, evidence, standards")]:::store

  subgraph UI["Surfaces"]
    WB["Reviewer workbench"]:::human
    PLG["DSH plugin + Ask (local LLM)"]:::cpu
  end

  IN --> ING --> REC
  IN -.-> EXT --> REC
  EMB --> DB
  REC --> DB
  DB --> VAL --> DB
  DB --> GATE
  DB --> WB
  PLG <--> DB
  WB <--> PLG
  WB -- "accept / modify / reject" --> DB
```

Blue = CPU on the reviewer's machine. Red = optional GPU notebooks, run in an environment the reviewer controls; only their outputs are imported. Yellow = local storage. Green = human review.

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

## 4. Extraction engines (pluggable)

GPU extraction is optional and runs offline in notebooks (`pipeline/`). Whatever engine is used, its outputs are imported with `import-live` and every value is reconciled against the local PDF text layer, which stays the source of truth.

- **Primary path:** Docling layout and tables plus Qwen2.5-VL (7B or 3B, chosen by available VRAM) for targeted facts and drawing reads (`pipeline/hyperion_gpu_pipeline.py`, Colab notebooks A and B).
- **Drawing path under evaluation:** Xiaomi OCR-0 (KIE mode) and IBM Granite Docling 2B for Plan & Profile sheets. This path is experimental and not yet tested end to end; it does not feed any rule.
- **Embeddings:** EmbeddingGemma-300m (768-d), computed in a notebook or on CPU with `embed-backfill`.

---

## 5. Plugin design (`plugins/dsh-dpr-extract/plugin`)

- A Cordis plugin for DeepSeek Harness (`src/index.ts`, `name = 'dsh-dpr-extract'`, `inject = ['tools']`), registered as a pnpm workspace member.
- Config: `sidecarDir`, `dsn`, `python`, `timeoutMs`.
- Tools (thin wrappers; every call runs the local Python sidecar `cli tool <dpr_*> <json>` through `src/sidecar.ts`): `dpr_register`, `dpr_ingest`, `dpr_extract_status`, `dpr_facts`, `dpr_evidence_search`, `dpr_standards_search`, `dpr_applicability`, `dpr_validate`, `dpr_findings`, `dpr_review`.
- Principles (from the source header): deterministic Python is authoritative; the model never approves a rule; answers must cite document, revision SHA-256, page, value, rule and clause; anything uncited is UNVERIFIED.
- The sidecar refuses a non-local Postgres DSN unless `HYPERION_ALLOW_REMOTE_DB=1`.
- The workbench Ask sidebar calls the same read-only `dpr_*` tools through a dev-server bridge (`ui/workbench/server/dpr-bridge.mjs`); without an LLM configured it answers with a deterministic router.
- Plugin loading inside the DSH host for the demo build is being finalised.
- CI: `tsc -b` of the plugin + registration test (blocking), and a plugin → sidecar CLI round trip against a migrated scratch database.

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

---
- Retrieval quality on a full project and the dense-score threshold are still being calibrated.

---

## 8. Evaluation method (preliminary)

Testing is in progress. The figures below are early, exploratory measurements and must not be read as final results.

- **Reference set:** 20 pages, 473 key facts, read by an AI model (Fable) acting only as an evaluation judge. Fable never runs inside Saarthi. The reference is **AI-reviewed, not human-labelled**, and is treated as candidate gold until human review (`plugins/dsh-dpr-extract/docs/HUMAN-REVIEW.md`) is done.
- **Phase A engine benchmark (preliminary, AI-reviewed):** text-layer baseline 95.6% key-fact accuracy; Xiaomi OCR-0 region mode 82.9%; Granite Docling 2B 81.7% on TCS drawings.
- **First live run (preliminary, `plugins/dsh-dpr-extract/docs/EVALS.md` §7.3):** on a small scalar sample (16 facts) precision 92.9%, recall 87.5%; TCS schedule cells 504/504; text-layer verification 253/254 facts.

---

## 9. Validation rules

22 rule cards in `plugins/dsh-dpr-extract/schemas/rules/`:
- **T2P-01 … T2P-12** – Traffic report ↔ Pavement design consistency and IRC:37-2018 checks (VDF, LDF, count location, growth rates, design traffic, cumulative MSA, survey dates, applicability, design period).
- **TCS-01 … TCS-06, TCS-08** – TCS schedule integrity (parsing, lengths, order, duplicates, gaps/overlaps, drawing register, page continuation).
- **TCS-C7, XDOC-01, XDOC-02** – cross-document rules. XDOC-01 uses Schedule B as the reference document (`xdoc.py`, `REFERENCE_DOC = "schedule_b"`).

Rule logic lives in Python (`t2p.py`, `tcs.py`, `xdoc.py`, `validators.py`); cards carry id, version, inputs, method, severity and approval.

---

## 10. Current status and known limitations

- End-to-end testing is not complete; findings in `docs/FINDINGS.md` are preliminary and under review.
- GPU engines ran in notebooks, not under the designed lifecycle manager; no VRAM-release claims.
- The experimental drawing path (§4) is not yet tested and does not feed any rule. A Plan & Profile ↔ Schedule B structure rule is proposed, not built.
- The importer records a single engine label for imported facts; per-engine labelling is pending.
- Some extraction gaps are known (`plugins/dsh-dpr-extract/docs/EVALS.md` §7.3), and TCS-C7 is sensitive to table header rows.
- `ops/reset-db.sh` is written for one development environment and is not yet portable.
- Retrieval quality on a full project and the dense-score threshold are still being calibrated.
