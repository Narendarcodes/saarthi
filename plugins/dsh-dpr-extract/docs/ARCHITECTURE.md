# Saarthi DPR Workbench: Architecture (revision 5.1)

Status: **PLAN ONLY. No product code exists for anything new in this revision.** Branch `feat/dpr-extract`, written on top of `33f36d36` (rev 4 = `c9eb3442`). Revision 5, 2026-12-04 ~13:30 IST.
Design input: owner brief `docs/REV5-BRIEF.md` (received 2026-12-04 12:32 IST). Implementation work order: `docs/IMPLEMENTATION-PLAN.md` (v3). Evaluation plan: `docs/EVALS.md` (rev 5).
Labels: **[V]** verified from a source opened (URL or repo path given), **[R]** taken from repo/handoff files, **[G]** guess or inference, **[U]** unverified, must be checked before building on it.

Owner: Golla Narendar. Freeze 2026-12-06 end of day IST. Submit 2026-12-07 11:00 IST. Fallback decision end of 2026-12-05.

---

## 0. What changed in revision 5 (and why)

| # | Change | Source | Replaces (rev 4) |
|---|---|---|---|
| R5-1 | Extraction engines for MVP: **Xiaomi OCR-0 (region mode)** and **IBM Granite Docling 2B** only. **OvisOCR3 and RapidOCR removed** from the MVP. No new OCR model without benchmark evidence. | brief §2 | 4 engines incl. RapidOCR (CPU) and OvisOCR3 |
| R5-2 | Stage 1 baseline = **PyMuPDF + pdfplumber** (pdfplumber added as table-geometry cross-check). | brief §2 | C2 "PyMuPDF only". **Conflict flagged, see §15 F1** |
| R5-3 | New Stage 4: **targeted visual interpretation** by the selected local LLM, only when extracted evidence is insufficient. | brief §2 | "Visual interpretation: none in hackathon checks" |
| R5-4 | RAG split into **two logical corpora** (Project Evidence, Standards) on shared Postgres infrastructure, with a **query router** (3 paths). Structured values are SQL only; **tables, cells, drawings are not blanket-embedded**. | brief §3 | one `rag_chunks` table incl. `table_record`/`formula_record` chunks |
| R5-5 | **Registration separated from ingestion**; standards ingestion is its own pipeline; **incremental** processing on new/updated documents. | brief §4 | registration inside cheap stage |
| R5-6 | New **standards applicability resolver**; tools split into `dpr_standards_search`, `dpr_applicability`, `dpr_validate`. Outcomes MATCHED / NEEDS_REVIEW / NOT_EVALUATED. | brief §5 | T2P-08 RAG-assisted, `dpr_module_run` |
| R5-7 | **Local LLM not frozen.** Qwen3.5-4B is a benchmark candidate. Model is a config profile, never a hardcoded checkpoint. | brief §6 | local route qwen3.5:4b as default [R STATUS] |
| R5-8 | **GPU lifecycle manager**: one worker *process* per model; kill + NVML-verified VRAM release; `empty_cache()` not trusted. LLM is a managed GPU model too. | brief §7 | in-process unload with `empty_cache()` |
| R5-9 | **DSH chat modes and plugin layer** made explicit; discovery spike required before any config change. Ask Saarthi sidebar (approved UI, `projects/hyperion/UI-PLAN.md`) is back in scope as the LLM interaction surface. | brief §6, §8 | "No chat sidebar" |
| R5-10 | Postgres schema extended: standards tables, applicability, ingestion runs, page classifications, lineage events, embedding-model registry. | brief §9 | 11 lineage + 3 RAG tables |
| R5-11 | RAG gap list closed or made explicit (§7.7). | brief header | - |

Kept from rev 4 unchanged: two functional modules (M-T2P primary, M-TCS second); one shared extraction pipeline with per-module manifests and artefact reuse; core end-to-end evidence lineage; Postgres single system of record; pgvector (no Qdrant in MVP); EmbeddingGemma 2 on CPU, fp32; deterministic Python checks are authoritative; draft standard cards with TODO-expert fields; missing input = Not evaluated; NHAI data never in git; local-only by default; master never touched.

Kept as history, not discarded: Phase A benchmark (M1/M2/M6/M7 results, commit `c3b6c49a`, `docs/EVALS.md` §3) and the code that produced it. Those results include engine outputs replayed from the review JSONs, some of them from engines now removed from the MVP (§15 F2).

## 0a. Owner resolutions (rev 5.1, owner 2026-12-04 13:14 IST): rev 5 accepted as the direction

| # | Owner resolution | Effect on this document |
|---|---|---|
| 1 (F1) | PyMuPDF stays the baseline; pdfplumber is used **selectively for table-geometry verification** only | O7 closed. See §4.1a for dependency and licensing |
| 2 (F2) | Run a **targeted Xiaomi OCR-0 benchmark** on full-page scanned DPR pages, scanned tables and low-quality scans. RapidOCR comes back **only** with evidence that Xiaomi can't cover the workload | O10 becomes benchmark task A4b (IMPLEMENTATION-PLAN v3.1); EVALS §5.1a |
| 3 (F3) | Ask sidebar stays, as a **secondary** interface. The primary experience is the end-to-end engineering evaluation workflow | O12 closed. §11: the dashboard flow comes first; the sidebar is never on the critical path |
| 4 | No dsh-documents / dsh-knowledge in the MVP without demonstrated compatibility **and** a clear capability advantage | §10.3 verdicts stand; no marketplace dependency in MVP |
| 5 | B0 first: read-only discovery of the three DSH chat modes, PTC and Fast Mode on the installed version; no guessed configuration | B0 partial results in `docs/DSH-MODES.md`; §10 points there |
| 6 | Start A0 only after verifying the latest migration contracts and schema dependencies | A0 pre-check done (IMPLEMENTATION-PLAN v3.1 §A0-pre); A0 not started |
| 7 | Realistic 2.5-day cut; protect integration, regression and release-verification time | IMPLEMENTATION-PLAN v3.1 §1, §4 |
| 8 | Lineage is a core MVP capability: **every finding links to source document, revision, page, extracted value, applicable rule and standards clause** | §12a below; release gate in EVALS §6 |

### 0a-1. Owner decisions 4 Dec 13:25 IST
- IRC:37 source: law.resource.org `irc.gov.in.037.2019.pdf`. The stored edition is the printed identity **IRC:37-2018, Fourth Revision, November 2018**, checked against the PDF at ingestion (a mismatch fails). The PDF and its text stay local (all rights reserved).
- GPU: not a blocker. Adapters run mock/replay; live inference, VRAM acceptance and throughput are hardware acceptance tasks (HW-1..3 in EVALS §6a).
- DSH "three chat modes" = the default composer's access-mode options Read Only / Workspace Write / Full access (DSH-MODES.md §2a). Latency per option is unmeasured (needs a running build).
- Applicability is evaluated from cl. 2.1, never assumed (T2P-08).

### 4.1a pdfplumber: dependency and licensing (verified on PyPI 2026-12-04)
| Package | Version (latest) | Licence | Pulled in by |
|---|---|---|---|
| pdfplumber | 0.11.11 | MIT | direct |
| pdfminer.six | ==20260107 (pinned by pdfplumber) | MIT | pdfplumber |
| pypdfium2 | >=5.15.2 | BSD-3-Clause / Apache-2.0 (+ PDFium dependency licences) | pdfplumber |
| Pillow | >=13.0.0 | MIT-CMU | pdfplumber |
| PyMuPDF (baseline) | 2.2 latest; Phase A tested 1.28.6 | **AGPL-3.0 or Artifex commercial** | direct |

Implications:
- pdfplumber's tree is permissive (MIT / BSD / Apache), so it adds **no new copyleft**. AGPL exposure still comes only from PyMuPDF (O1 unchanged).
- pdfplumber brings a **second and third PDF parser** (pdfminer.six, PDFium). Its output is used **only** for cell boundaries and ruling lines on `table_schedule` pages. It never supplies values directly; any value disagreement becomes a reconciliation `conflict`.
- Pin exact versions in `pyproject.toml` (optional extra `tables`). PyMuPDF's major jump (1.28 to 2.2) means Phase A must be **re-tested before upgrading**; until then, pin the tested 1.28.x [G].
- Install size and the Windows wheels (pypdfium2) on the owner laptop are unverified [U].

### 12a. Lineage contract for every finding (owner resolution 8)
A finding is invalid (fails the release gate) unless one query returns all of:
`source_documents.filename` -> `document_revisions.sha256 + revision_label` -> `pdf_page_index + printed_page_label` -> `engineering_facts.raw_value, normalized_value, unit, bbox` (each input) -> `extracted_artifacts` + `extraction_runs` (engine, mode live/replay) -> `validation.rules (id, version, card_sha256)` -> `standards.clauses (clause_no, edition)`, **or** the explicit marker `internal-consistency` for rules with no standard (TCS-01..09, T2P compare-only) -> `project_applicability` outcome + basis -> `validation_runs` -> `findings` -> `review_decisions`.
- Applicability `NOT_EVALUATED` or `NEEDS_REVIEW` still links the candidate clause, or records `clause = none` with a reason. It never leaves the link silently empty.
- Enforced in A0 by NOT NULL / CHECK constraints (`evidence_links` needs >= 1 fact, plus a clause link or an `internal_consistency = true` flag on the rule) and tested in A3.

---

## 1. Product scope

### 1.1 Hackathon MVP (must work by freeze)
| Component | Status target |
|---|---|
| M-T2P Traffic-to-Pavement consistency auditor (T2P-01..08) | functional, deterministic |
| M-TCS TCS Schedule Integrity auditor (TCS-01..09) | functional, deterministic |
| Shared registration + ingestion + selective extraction (Xiaomi, Granite) with replay | functional; GPU runs on 16 GB host, replayed on laptop |
| Core evidence lineage (finding -> fact -> artefact -> run -> revision sha256) | functional |
| Project Evidence Corpus + Standards Corpus, hybrid retrieval, query router | functional, small top-k, cited |
| Standards applicability resolver | functional, returns MATCHED only for expert-confirmed rules; otherwise NEEDS_REVIEW / NOT_EVALUATED |
| Local LLM orchestration (tool calls, explain, summarise) in DSH | functional with the benchmark winner; config-swappable |
| GPU lifecycle manager | functional on the GPU host |
| Review dashboard (approved UI v3) on real data for T2P/TCS findings | functional |

### 1.2 Post-hackathon (explicitly not claimed)
OvisOCR / RapidOCR or any other OCR re-introduction (only with benchmark evidence); visual (ColPali-style) retrieval over drawings; geometric/dimensional cross-section compliance; Qdrant; reranker if not justified by the retrieval eval; knowledge graph; multi-project standards governance UI; amendment ingestion automation; Hindi/Gujarati OCR quality work; CI-gated distribution build (blocked on AGPL decision O1).

Claims we will make: two deterministic modules on one shared pipeline; core lineage; cited hybrid retrieval over two separate corpora with measured precision/recall; applicability resolution that never self-approves; a local LLM that explains but never decides.

---

## 2. Architecture diagram

```mermaid
flowchart TB
  classDef gpu fill:#ffe3e3,stroke:#c92a2a,stroke-width:2px
  classDef cpu fill:#e7f5ff,stroke:#1864ab
  classDef store fill:#fff9db,stroke:#e67700
  classDef human fill:#ebfbee,stroke:#2b8a3e
  classDef future stroke-dasharray: 5 5

  subgraph IN["1 NHAI project inputs (private, never git)"]
    P1[DPR Reports / Traffic Survey / Pavement Design]
    P2[Technical Schedules A-D, TCS Schedule]
    P3[TCS drawings, Plan & Profile]
    P4[Excel / DOCX / PPTX]
    S1[Standards: IRC, MoRTH, NHAI circulars]
  end

  subgraph REGI["2 Registration and ingestion (CPU)"]
    REG[Document registration: project, doc id, sha256, type, revision, source, status]:::cpu
    INC[Incremental change detector: new sha256 / superseded revision]:::cpu
    STDREG[Standards registration: standard id, edition, amendment]:::cpu
  end

  subgraph CLS["3 Page classification (CPU)"]
    HB[Stage 1: PyMuPDF text+coords, pdfplumber tables, PDF health]:::cpu
    PC[Stage 2: page class: report, table/schedule, drawing, diagram/map, other]:::cpu
  end

  subgraph EXT["4 Hybrid extraction"]
    XI[Stage 3a: Xiaomi OCR-0 region mode: tables, schedules, scanned table regions]:::gpu
    GD[Stage 3b: Granite Docling 2B: drawings, complex layout]:::gpu
    VL[Stage 4: LLM visual interpretation, only on insufficient evidence]:::gpu
  end

  GPU[16 Sequential GPU lifecycle manager: one worker process at a time, load, run, persist, kill, verify VRAM]:::gpu

  subgraph RECN["5 Reconciliation and canonical facts (CPU)"]
    RC[Normalise, keep raw value + unit, compare sources, record discrepancies, bbox + provenance]:::cpu
  end

  subgraph PG["6 PostgreSQL (one database, separate schemas)"]
    CORE[(core: projects, documents, revisions, ingestion runs, page classes, artefacts, facts)]:::store
    VAL[(validation: rules, applicability, runs, findings, evidence links, reviews, lineage events)]:::store
    PEC[(7 Project Evidence Corpus: core.evidence_chunks + tsvector + pgvector, project-scoped)]:::store
    STC[(8 Standards Corpus: standards.editions, clauses, chunks, + tsvector + pgvector, global)]:::store
  end

  subgraph RAG["9 Minimal RAG retrieval (CPU)"]
    EMB[EmbeddingGemma 2, fp32 CPU]:::cpu
    QR[Query router: SQL facts / project evidence / standards / combined]:::cpu
    HY[Hybrid search: metadata pre-filter, tsvector + pgvector, RRF, small top-k, abstain on empty]:::cpu
  end

  APP[10 Standards applicability resolver: MATCHED / NEEDS_REVIEW / NOT_EVALUATED]:::cpu
  DV[11 Deterministic engineering validation: Python rule functions, authoritative]:::cpu

  subgraph LLMO["12 Local LLM orchestration (GPU host or laptop, configurable)"]
    LLM[Selected local LLM: tool calls, routing hints, explain findings, summarise evidence]:::gpu
  end

  subgraph DSH["13 DSH chat modes and plugin layer"]
    CM[Chat mode: fastest mode default; standard fallback; deep mode on request]:::cpu
    PL[Saarthi plugin dsh-dpr-extract: dpr_register, dpr_ingest, dpr_facts, dpr_evidence_search, dpr_standards_search, dpr_applicability, dpr_validate, dpr_review, dpr_snapshot]:::cpu
  end

  subgraph UI["14 Human review dashboard (ui/workbench)"]
    RD[Evaluation Centre, Review Desk, Register, Corridor, Ask Saarthi sidebar]:::human
  end

  REP[15 Evidence lineage + evaluation report: snapshots, metrics.json]:::store

  P1 & P2 & P3 & P4 --> REG --> INC --> HB --> PC
  S1 --> STDREG --> HB
  PC -->|table/schedule regions with weak text layer| XI
  PC -->|drawings, complex layout| GD
  PC -->|text layer usable| RC
  XI & GD --> RC
  RC -->|evidence insufficient| VL --> RC
  GPU -. schedules .-> XI
  GPU -. schedules .-> GD
  GPU -. schedules .-> VL
  GPU -. schedules .-> LLM
  RC --> CORE
  CORE -->|narrative + context text only| PEC
  STDREG -->|clause-aware chunks| STC
  PEC & STC --> EMB
  QR --> CORE
  QR --> HY
  HY --> PEC
  HY --> STC
  CORE --> APP
  STC --> APP
  VAL --> APP
  APP --> DV
  CORE --> DV
  DV --> VAL
  LLM <--> CM <--> PL
  PL --> QR
  PL --> APP
  PL --> DV
  PL --> RD
  VAL --> RD
  RD -->|accept / modify / reject| VAL
  VAL --> REP
  CORE --> REP
  FUT[Future: ColPali visual retrieval, Qdrant, OCR re-additions after benchmark]:::future -.-> PG
```

Legend: red = GPU (16 GB host only; never more than one worker resident), blue = CPU (laptop or host), yellow = storage, green = human. Project Evidence and Standards share the PostgreSQL instance, extensions and retrieval code, but are separate schemas and separate retrieval scopes (§7.1).

---

## 3. Registration and ingestion

### 3.1 Document registration (separate step, cheap, idempotent)
`dpr_register(path, project_id, doc_type, revision_label, source)` writes `core.source_documents` + `core.document_revisions` only: project id, document id, SHA-256, document type, revision label, source (where it came from, e.g. Drive folder id), upload timestamp, byte size, format, `processing_status = registered`. No extraction runs at this step. Same SHA-256 already registered = no-op returning the existing revision.

### 3.2 Project ingestion (`dpr_ingest(revision_id)`)
1. Load the registered revision; open an `core.ingestion_runs` row (pipeline version, started_at, status).
2. Stage 1 baseline (§4.1) on every page.
3. Stage 2 page classification (§4.2) -> `core.page_classifications`.
4. Route pages/regions to engines (§4.3) only where Stage 1 is insufficient and a module manifest needs the region (rev 4 §3.4 manifests kept).
5. Normalise artefacts -> `core.extracted_artifacts` (immutable).
6. Reconcile -> `core.engineering_facts` (§4.5).
7. Create **selective** retrieval chunks for the Project Evidence Corpus (§7.2).
8. Embed those chunks on CPU (§7.4).
9. Write lineage events for every step (`validation.lineage_events`), close the ingestion run with counts and warnings.

### 3.3 Incremental processing
- Key: `(document_id, revision sha256)`. A new SHA-256 for an existing `document_id` creates a new revision and marks the previous one `superseded_by`.
- Artefacts are cached by `(revision_id, anchor_key, artifact_type, engine, engine_version, params_hash)` (rev 4 §3.3); unchanged pages are detected by **page content hash** and their artefacts are linked, not re-extracted [G: page-hash reuse across revisions is an implementation choice].
- On supersession: old revision's facts stay (history), are excluded from `fact_current`; its evidence chunks get `is_active = false` (excluded from retrieval, kept for audit); findings that cited them are flagged `stale_input` and must be re-run.
- Nothing rebuilds the whole knowledge base; re-index is per revision.

### 3.4 Standards ingestion (separate pipeline, `std_ingest`)
1. Register standard + edition (+ amendment/errata as its own registered document linked to the edition).
2. Stage 1 extraction (PyMuPDF/pdfplumber); scanned standards go to Xiaomi via the GPU manager (same engines, separate run records).
3. Extract clause hierarchy (clause, subclause, page, heading path); keep tables and formulas as clause-attached artefacts.
4. Clause-aware chunks (§7.3) -> `standards.chunks`; embed on CPU.
5. Rules derived from a clause are created as `validation.rules` with `approval_status = draft`. **They are not executable as code-compliance checks until an expert sets `expert_confirmed`** (rev 4 §7.2 card workflow kept).

---

## 4. Extraction architecture (hybrid pipeline preserved)

### 4.1 Stage 1: baseline (CPU, every page)
- **PyMuPDF**: native text with word coordinates (normalised bbox 0-1, top-left origin), PDF health checks already built and benchmarked in M1 (junk layer, hidden white text, lost superscripts, image-only pages/regions, microtext) [R `sidecar/hyperion_extract/textlayer.py`].
- **pdfplumber**: table ruling/cell geometry on pages Stage 2 marks as tabular, as a second opinion on cell boundaries; never a second source of values that bypasses reconciliation. Licence: MIT [U: confirm on PyPI before adding]. Added per brief; conflicts with rev 4 decision C2 (§15 F1).
- Printed page label + physical page index both stored (rev 4).
- Text-layer and table-quality score per page -> drives routing.

### 4.2 Stage 2: page classification (CPU)
Classes: `report_text`, `table_schedule`, `engineering_drawing`, `diagram_map`, `other`. Built on the M2 router [R `router.py`, 20/20 on tuning pages, not held-out]. Output also carries `text_layer_usable` and `needs_engine` flags.

### 4.3 Stage 3: selective extraction (GPU, via lifecycle manager)
| Trigger | Engine | Notes |
|---|---|---|
| `table_schedule` region with unusable or suspicious text layer; image-only table pages | **Xiaomi OCR-0, region detection mode** | GPU host only; model id, revision and licence [U] |
| `engineering_drawing`, complex layout / multi-column / title blocks | **IBM Granite Docling 2B** | GPU host only; licence Apache-2.0 [U: confirm on model card] |
| image-only `report_text` pages | **gap: no MVP engine** -> region marked `Needs extraction` unless Xiaomi handles it in the benchmark | consequence of removing RapidOCR (§15 F2) |

Removed from MVP: OvisOCR3, RapidOCR. Their code paths (if any) stay in git history; the router stops selecting them.

### 4.4 Stage 4: targeted visual interpretation (GPU)
Triggered only when: (a) a manifest-required region is still `unextracted` or `conflict` after Stage 3, or (b) a diagram/drawing needs interpretation a check explicitly declares. The LLM receives the page crop plus the extracted context and must return JSON (`value`, `unit`, `bbox`, `confidence`, `reason`). Its output is stored as an artefact with `engine = llm_visual` and enters reconciliation as **`ocr_sourced`-equivalent: never auto-accepted, always reviewed** unless corroborated by another source.

### 4.5 Stage 5: reconciliation (CPU)
Built on M6 [R `reconcile.py`]: normalise values (units, superscripts, chainage `137+800` -> 137800 m), **keep raw value and raw unit**, compare overlapping sources (text layer, pdfplumber, Xiaomi, Granite, LLM-visual), record every discrepancy as a `conflict` with both values, preserve page, bbox and `artifact_ids`. Status set: `verified`, `ocr_sourced` (+corroborated flag), `conflict`, `unextracted`. Gate kept: auto-accepted-but-wrong = 0.

---

## 5. GPU lifecycle manager

### 5.1 Contract
Models under management: Xiaomi OCR-0, Granite Docling 2B, the selected LLM (when it runs on the GPU host). EmbeddingGemma 2 runs on CPU and is outside the manager initially.

Cycle per job group: **load -> execute -> persist -> release references -> stop worker -> verify VRAM release -> load next.**

### 5.2 Design
- A supervisor (CPU, long-lived) owns a queue grouped by model. For each group it **spawns a fresh worker process** (`multiprocessing` spawn or subprocess) that loads exactly one model.
- The worker processes all queued regions, writes each output as an artefact + run record (atomic, so a crash loses at most the item in flight), then exits.
- Supervisor waits for exit with a timeout; on timeout sends SIGTERM, then SIGKILL; marks in-flight items `failed`.
- **VRAM verification after exit**: read device memory via NVML (`pynvml` / `nvidia-smi --query-gpu=memory.used`), require `used <= baseline + tolerance` (tolerance default 300 MB, configurable) and no process from this supervisor listed on the GPU. Retry the check for up to N seconds; if not released, mark the GPU `dirty`, refuse to load the next model and raise an operator alert. `torch.cuda.empty_cache()` is called inside the worker but never relied on (brief §7).
- Recorded per run: model id + revision, peak VRAM (`torch.cuda.max_memory_allocated()` and NVML peak sampled), load time, run time, released-ok flag, exit code.
- Failure handling: OOM, timeout, crash -> run `failed`, regions stay `Needs extraction`, next model still runs. Max retries per region configurable (default 1).
- LLM serving: if the selected LLM is served by an external local server (Ollama / llama.cpp / vLLM), the manager stops that server process (or unloads the model through its API, then verifies with NVML) before loading an extraction model. Which server is used depends on the LLM benchmark (§8) [U].

### 5.3 Where things run
| Workload | Device | Machine |
|---|---|---|
| Registration, Stage 1/2, reconciliation, validation, applicability, retrieval, embeddings | CPU | laptop or GPU host |
| Xiaomi, Granite, LLM visual interpretation | GPU | 16 GB host only (one at a time); outputs replayed on laptop as `mode=replay` (rev 4 kept) |
| LLM chat/tool orchestration in the demo | **open (O8)**: GPU host, or a quantised model on the 4 GB laptop GPU/CPU | decided by the LLM benchmark |

---

## 6. PostgreSQL data model (logical)

One database, three schemas: `core` (project data), `standards` (global, not per project), `validation` (rules, runs, findings, review, lineage). Extensions: `pgvector`, `pgcrypto`. All ids UUID unless noted. Immutable tables: app role has no UPDATE/DELETE (rev 4 kept); corrections are append-only review rows.

| # | Table | Key columns | Scoping / FKs |
|---|---|---|---|
| 1 | `core.projects` | id (text, e.g. NH-753B), name, created_at, config JSONB | - |
| 2 | `core.source_documents` | id, project_id, filename, doc_type, source_role, format, source | FK projects |
| 3 | `core.document_revisions` | id, source_document_id, revision_label, sha256 UNIQUE, bytes, page_count, registered_at, storage_uri (local, never git), processing_status, superseded_by NULL | FK source_documents; self-FK |
| 4 | `core.ingestion_runs` | id, revision_id, pipeline_version, started_at, finished_at, status, counts JSONB, warnings JSONB | FK revisions |
| 5 | `core.page_classifications` | revision_id, pdf_page_index, printed_page_label, page_sha256, class, text_layer_usable, table_quality, needs_engine, classifier_version | PK (revision_id, pdf_page_index, classifier_version) |
| 6 | `core.extraction_runs` | id, revision_id, ingestion_run_id, stage, engine, engine_version, model_revision, params_hash, mode (live/replay), source_run_id, host, device, peak_vram_mb, vram_released_ok, status | FK revisions, ingestion_runs |
| 7 | `core.extracted_artifacts` | id, run_id, revision_id, artifact_type, anchor JSONB, anchor_key, payload JSONB, payload_sha256 | UNIQUE cache key (rev 4 §3.3) |
| 8 | `core.engineering_facts` | id, project_id, revision_id, label, parameter_code, raw_value, raw_unit, normalized_value, unit, pdf_page_index, printed_page_label, bbox, char_start, char_end, artifact_ids[], normalization JSONB, status, confidence, chainage NUMRANGE | FK revisions; project-scoped |
| 9 | `core.evidence_chunks` (Project Evidence Corpus) | id, project_id, revision_id, chunk_type (narrative, section_context, table_summary), text, heading_path, pdf_page_index, bbox[], char_start, char_end, fact_ids[], lang, ocr_confidence, is_active, content_sha256, chunker_version, tsv tsvector | FK revisions; filter on project_id + is_active |
| 10 | `core.evidence_embeddings` | chunk_id, model_id, embedding vector(768) | PK (chunk_id, model_id); FK embedding_models |
| 11 | `standards.documents` | id, standard_id (e.g. IRC:37), title, issuer (IRC/MoRTH/NHAI), source_url, licence_note | global |
| 12 | `standards.editions` | id, document_id, edition (e.g. 2018), revision_sha256, status (current/superseded/withdrawn), supersedes NULL, effective_from, storage_uri | FK documents |
| 13 | `standards.amendments` | id, edition_id, amendment_no, date, revision_sha256, affects_clauses text[] | FK editions |
| 14 | `standards.clauses` | id, edition_id, clause_no, subclause, heading_path, page, text_sha256, amended_by NULL, verification_status (unverified/expert_confirmed), applicability JSONB | UNIQUE (edition_id, clause_no, subclause) |
| 15 | `standards.chunks` (Standards Corpus) | id, clause_id, edition_id, chunk_type (clause_text, clause_table, clause_formula), text, page, bbox[], char_start, char_end, is_active, chunker_version, tsv | FK clauses; never merged across editions |
| 16 | `standards.embeddings` | chunk_id, model_id, embedding vector(768) | PK (chunk_id, model_id) |
| 17 | `core.embedding_models` | id, name (EmbeddingGemma 2), revision, dims, prompt_template, dtype, created_at | referenced by both embeddings tables |
| 18 | `validation.rules` | id, version, card JSONB, card_sha256, code_ref, clause_id NULL, approval_status (draft/expert_confirmed), approved_by, approved_at | PK (id, version); FK standards.clauses |
| 19 | `validation.project_applicability` | id, project_id, parameter_code, rule_id, rule_version, clause_id, edition_id, outcome (MATCHED/NEEDS_REVIEW/NOT_EVALUATED), basis JSONB (schedule ref, consultant citation, retrieval_run_id), decided_by (resolver/human), created_at | links project to global standards without copying them |
| 20 | `validation.validation_runs` | id, project_id, module, module_version, rule_id, rule_version, applicability_id, input_fact_ids[], computed JSONB, result_state, started_at | FKs |
| 21 | `validation.findings` | id, validation_run_id, severity, state, message, observation_text (LLM draft, editable), review_status | FK validation_runs |
| 22 | `validation.evidence_links` | id, finding_id, fact_id NULL, chunk_id NULL, clause_id NULL, role (lhs/rhs/input/clause/retrieval), retrieval_run_id NULL | >= 1 link per finding |
| 23 | `validation.review_decisions` | id, target_type, target_id, action (accept/modify/reject/comment), previous_value, corrected_value, reviewer, reason, created_at | append-only |
| 24 | `validation.retrieval_runs` | id, project_id NULL, route, query, normalised_query, filters JSONB, model_ids, top_k, results JSONB (ids, lexical/dense/fused scores), abstained, latency_ms JSONB, actor, created_at | per-query log |
| 25 | `validation.lineage_events` | id, project_id, event_type, subject_type, subject_id, parent_ids[], payload JSONB, created_at | append-only, one row per pipeline step |
| 26 | `validation.report_snapshots` | as rev 4 | - |

Views: `core.fact_current` (latest review correction applied, superseded revisions excluded), `standards.clause_current` (latest non-withdrawn edition + amendments applied, *only for display*; checks always pin edition).

Standards are stored **once** globally; projects reference them through `project_applicability` and `rules.clause_id`, so no per-project copies.

---

## 7. RAG architecture

### 7.1 Two corpora, one infrastructure
| | Project Evidence Corpus | Standards Corpus |
|---|---|---|
| Schema | `core.evidence_chunks` + `core.evidence_embeddings` | `standards.chunks` + `standards.embeddings` |
| Scope filter (mandatory, applied before ranking) | `project_id`, `is_active`, optional doc_type/revision | `edition_id` (or standard_id + edition), `is_active`, `verification_status` shown |
| Content | narrative text, section context, optional table summaries | clause text, clause tables, clause formulas |
| Not in corpus | numeric facts, table cells, drawings, images (SQL / document store) | other editions mixed in one chunk |
| Code path | shared `rag` package: chunker per corpus, one embedder, one hybrid search function parameterised by corpus | same |

### 7.2 Project Evidence chunking (selective)
- Index: narrative paragraphs and section text (`narrative`), the heading path + first paragraph of each section (`section_context`), and **optional** one-sentence table descriptors (`table_summary`: table title, column headers, page, linked fact ids, **no cell values**) so a question can find *where* a table is; values then come from SQL.
- Do not embed: every numeric fact, every table cell, images, drawings.
- Chunk size ~300-500 tokens on section boundaries [G]; dedupe by `content_sha256` across revisions.
- Each chunk keeps page, bbox list, char_start/char_end, `fact_ids` it mentions, `lang`, `ocr_confidence`.

### 7.3 Standards chunking (clause-aware)
- One chunk = one clause or subclause (split long clauses on sentence boundaries, never across clause numbers).
- Metadata: standard id, edition, clause number, subclause, page reference, source (URL/file sha256), amendment info, verification status, applicability metadata.
- Tables and formulas inside a clause are their own chunk types linked to the clause.
- Never merge different editions; the same clause number in two editions gives two chunks.

### 7.4 Embeddings
EmbeddingGemma 2 (text, 768-d, 8,192 ctx, prompt templates, **no fp16**) on CPU fp32 [V rev 4: https://ai.google.dev/gemma/docs/embeddinggemma/model_card_2]. Model, revision and dims recorded in `core.embedding_models`; every embedding row carries `model_id`. Subject to the throughput/memory benchmark (EVALS §5.5); fallback = lexical-only, labelled.

### 7.5 Query router (three retrieval paths + SQL)
| Path | When | Does |
|---|---|---|
| SQL facts | question names a parameter/value ("What traffic value was proposed?") | `fact_current` query; optional project-evidence lookup for context only |
| 1 Project evidence | "where is / what does the report say about" | hybrid search over Project Evidence, project-scoped |
| 2 Standards clause | "which clause governs" | standards search + `dpr_applicability` |
| 3 Combined | "is the proposed value compliant?" | SQL fact + applicability (verified rule) + supporting clause chunk; deterministic `dpr_validate` produces the result |

Routing is a deterministic classifier first (keyword/pattern rules on parameter codes, clause-number patterns, intent verbs) with the LLM allowed to *propose* a route; the router never searches every corpus by default. top-k default 5 per path, configurable (`rag.top_k`).

### 7.6 Hybrid search
Pre-filter -> lexical (`tsvector`, `simple` config so clause numbers like `4.6.2`, `IRC:37` and chainages survive tokenisation [G: verify with a test]) + exact-identifier path (clause_no, chainage, parameter_code by indexed equality) -> dense (pgvector HNSW cosine) -> Reciprocal Rank Fusion (k=60 default) -> parent-context expansion -> **abstain if no result passes the minimum fused score or the scope filter returns nothing** ("No source found", never a guess). Reranker: none in MVP (§7.7).

### 7.7 RAG gaps reviewed (brief header list + architect additions)
| Gap | Decision in rev 5 | MVP? |
|---|---|---|
| Embedding model/version/dim on each row; re-embed on model change | `embedding_models` registry; `(chunk_id, model_id)` PK; new model = new rows, search pins one model_id; old rows dropped after switch | yes |
| Invalidate chunks when a revision is superseded | `is_active=false` on supersession; findings citing them flagged `stale_input` | yes |
| Standards amendment/errata supersession | `standards.amendments`, `clauses.amended_by`, edition `status`; retrieval shows amendment banner; checks pin edition | yes (schema + banner); amendment ingestion automation post-hackathon |
| OCR-confidence weighting | `ocr_confidence` stored; chunks below threshold demoted in fusion (multiplier) and labelled "OCR text" | yes (simple multiplier) |
| Char-offset and bbox citation spans | `char_start/char_end` + bbox list on every chunk; UI highlights span | yes |
| Retrieval gold set | written before indexing, human-labelled, both corpora (EVALS §5.3) | yes |
| Reranker decision | **no reranker in MVP**; add only if eval shows precision@5 gain >= 0.1 at acceptable CPU latency | decided: no |
| Table-to-text summaries | `table_summary` chunks with title/headers/page only, **no values** | optional, cut first |
| Abstain on empty retrieval | mandatory; logged as `abstained=true` | yes |
| Per-query logging and latency | `retrieval_runs` with per-stage latency (filter, lexical, dense, fuse) | yes |
| Hindi and Gujarati text | store `lang` per chunk (script detection); `simple` tsvector config (no stemming); EmbeddingGemma 2 multilingual quality [U]; Gujarati OCR quality in Xiaomi [U] | detect + store only; quality work post-hackathon |
| **Added:** lexical tokenisation of clause ids/chainages | `simple` config + exact-identifier path | yes |
| **Added:** domain abbreviations (MSA, VDF, LDF, CVPD, AADT) | small synonym table used for query expansion | yes |
| **Added:** prompt injection via retrieved text | retrieved text passed to the LLM as quoted data with ids; tools never executed from document text | yes |
| **Added:** LLM context budget | max passages and tokens per route configured to the selected LLM's context | yes |
| **Added:** eval leakage | gold queries frozen before indexing; held-out pages never tuned on | yes |
| **Added:** index staleness | `chunker_version` + `model_id` checked at query time; mismatch = warning in UI | yes |
| **Added:** retrieval result is a lead, not evidence | kept from rev 4: becomes evidence only when pinned by a reviewer or by the resolver via an expert-confirmed rule | yes |

---

## 8. Local LLM (not finalised)

- Configured as `llm.profile` (server, model id, quantisation, context, vision on/off). **No checkpoint is hardcoded** in code, docs or plugin manifests.
- Candidates for benchmarking: Qwen3.5-4B (current DSH local route [R STATUS]) and any others the owner names [U: none named yet].
- Benchmark dimensions (EVALS §5.6): tool-calling reliability, structured JSON validity, reasoning on engineering explanations, visual interpretation on drawing crops, peak VRAM, quantised throughput, local serving compatibility (OpenAI-compatible endpoint used by DSH).
- Responsibilities: tool orchestration, user interaction, proposing a query route, explaining findings, summarising evidence with citations, drafting observation text.
- Prohibited: inventing clauses, approving rules, deciding pass/fail, writing facts. Every LLM statement shown in the UI must cite fact/chunk ids; uncited text renders UNVERIFIED (ui-spec registry, rev 4).
- Granite Docling 2B is an extraction engine, not the LLM.
- Existing OpenAI-compatible / Claude API-key configuration stays untouched; cloud models stay opt-in, off by default [R STATUS].

---

## 9. Standards applicability and validation

### 9.1 `dpr_applicability` resolver
Input: parameter code, value + unit, project type, design context (e.g. design period, carriageway type), referenced standards (consultant citations, Schedule D), applicable edition.
Steps:
1. Candidate standards = Schedule D / contract references first, then consultant citations (consultant citations never presumed governing; rev 4 kept).
2. Retrieve candidate clauses: exact clause-id path if cited, else standards search (top-k small) within candidate editions.
3. Check clause `applicability` metadata against project type/context.
4. Match against `validation.rules` linked to the clause.
5. Return:
   - **MATCHED**: exactly one rule, `approval_status = expert_confirmed`, edition pinned, applicability conditions satisfied.
   - **NEEDS_REVIEW**: candidates found but rule is draft, more than one candidate, applicability ambiguous, or edition not pinned.
   - **NOT_EVALUATED**: no candidate standard/clause/rule, or the standard text is not available (e.g. IRC:108, IRC:64, MoRTH today).
Writes `validation.project_applicability` with its basis (citations, retrieval_run_id). A human can override; that is a review decision.

### 9.2 `dpr_validate`
Runs deterministic Python rule functions (rev 4 §7.3 cards: YAML card + pure function + fixtures). Compliance thresholds are used only on MATCHED; otherwise the rule runs compare-only (document vs document) or returns Not evaluated. The LLM is never in this path.

### 9.3 Finding contents (mandatory)
Rule id + version, clause + edition (or `internal-consistency`), input values with fact ids, formula and threshold (as stated in the card), computed result, state, source evidence links, review status.

### 9.4 Tool separation
| Tool | Responsibility |
|---|---|
| `dpr_register` | registration only |
| `dpr_ingest` | project ingestion pipeline for a revision |
| `std_register`, `std_ingest` | standards pipeline (admin) |
| `dpr_facts` | read facts with lineage (SQL path) |
| `dpr_evidence_search` | Project Evidence retrieval (path 1) |
| `dpr_standards_search` | Standards retrieval (path 2) |
| `dpr_applicability` | resolver (§9.1) |
| `dpr_validate` | run module rules (§9.2) |
| `dpr_review`, `dpr_snapshot`, `dpr_eval`, `dpr_extract_status` | as rev 4 |

Module rule tables T2P-01..08 and TCS-01..09: unchanged from rev 4 §4 (in git at `c9eb3442`). T2P-08 now calls `dpr_applicability` instead of returning Review required directly.

---

## 10. DSH chat modes and plugin layer

### 10.1 Facts so far
- Installed/pinned DSH: `dsh-v0.2.2-rc.5` (commit 9c2670d3) on `upgrade/dsh-v0.2.2-rc.5`; full build unverified (needs >= 16 GB RAM) [R STATUS].
- **B0 (rev 5.1): see `docs/DSH-MODES.md`.** rc.5 has no single three-value chat-mode setting. It has four independent axes: tool presentation native/ptc, reasoning effort (off/low/medium/high, per model), plan mode, Agent Teams. Which three the brief means is **blocked on the owner**. Latency is unmeasured (no running build).
- `dsh-fast-mode` exists on npm: latest 1.7.48, MIT, `engines.dsh >=0.2.0-rc.1`, described as prompt-side "same model, half the output" [V https://registry.npmjs.org/dsh-fast-mode, read 2026-12-04]. Whether rc.5 satisfies its engine range under semver prerelease rules [U].
- PTC is built into DSH core (`packages/core/tool-executor-ptc`, `docs/subsystems/ptc-runtime.md`) [V rc.5 tree]; no npm `dsh-ptc` [V].
- dsh-fast-mode vs rc.5: fails strict semver, passes with includePrerelease [V local semver 7]. The loader's rule is unread [U].
- Chat modes are not agent presets and not marketplace plugins; the plan keeps them separate.

### 10.2 Policy (until B0 reports)
Default = the fastest chat mode that passes the tool-calling eval; standard mode as fallback; deep mode only when the user explicitly asks for deeper analysis. No configuration change before B0 confirms the installed version and mode names.

### 10.3 Marketplace candidates (verified 2026-12-04 from registry.npmjs.org)
| Package | Latest | Licence | DSH compatibility | Data locality | Duplicates Saarthi? | Verdict |
|---|---|---|---|---|---|---|
| `dsh-knowledge` | 0.5.4 | **AGPL-3.0** | no `engines.dsh` declared; node ^22.19 or >=24 | embeddings via OpenAI-compatible / Ollama / local / lexical (per description) | yes: bases, chunking, embeddings | **Do not use** (duplicates two-corpus RAG; no lineage/edition model; AGPL) |
| `@yadsh/dsh-documents` | 0.9.3 | MIT | peers list `0.2.2-rc.3`, not rc.5 [V]; earlier review: passes only with includePrerelease [R] | Docling HTTP + from_url network paths [R] | partly (Markdown, manifest) | **Do not use in MVP**. *Correction to rev 4:* 0.9.3 **is** on npm under the `@yadsh` scope; the unscoped `dsh-documents` is a different package |
| `dsh-documents` (unscoped) | 1.2.1 | MIT | `engines.dsh >=0.2.1-rc.3` | local UI document library | no (viewer/notes UI) | not needed |
| `dsh-doc-reader` | 0.2.0 | MIT | peer `@deepseek-ai/dsh-tools` 0.2.0-rc.2 / 0.2.1-rc.2 / 0.2.1-rc.3 only, **excludes rc.5** [V] | reads from disk **or URL**; local OCR | yes (extraction) | **Do not use** |
| `dsh-document-reader` | 2.0.0 | MIT | no engines declared | reader/editor UI | no | not needed |
| `dsh-fast-mode` | 1.7.48 | MIT | `engines.dsh >=0.2.0-rc.1` | prompt-side only | no | **candidate**, evaluate in B0 |

Saarthi keeps its own plugin `dsh-dpr-extract` (TS) + Python sidecar for extraction, applicability and validation (rev 4 §9).

---

## 11. Human review dashboard
Approved UI v3 (`projects/hyperion/UI-PLAN.md`, `ui/workbench` slices 1-8 on `feat/workbench-ui`) is the dashboard: Evaluation Centre, Review Desk (Accept/Modify/Reject), Register + export, Corridor, KB, Model Hub, Settings, Ask Saarthi sidebar. Rev 5 wiring: Review Desk and Register read `validation.findings` + evidence links; KB screen lists `standards.editions` with verification status; Model Hub reads `llm.profile`, embedding model and the GPU manager's last runs; Ask sidebar talks to the LLM through DSH tools only, and every answer part must carry citations (ui-spec registry; uncited = UNVERIFIED). Sample/UNVERIFIED labels stay until real data replaces them.

---

## 12. Evidence lineage and evaluation report
Lineage chain from rev 4 §5.1 kept and extended: `... -> page classification -> extraction run (device, peak VRAM, released_ok) -> artefact -> fact -> [retrieval run] -> applicability decision -> validation run -> finding -> evidence link -> review decision -> report snapshot`. Every step also writes a `lineage_events` row. Acceptance: one SQL query resolves any finding to revision SHA-256s, engine runs, rule version, clause/edition and applicability basis. Evaluation report: `metrics.json` + Markdown report per EVALS §6.

---

## 13. Risks and limitations (rev 5 additions; rev 4 §11 still applies)
| Risk | Mitigation |
|---|---|
| Removing RapidOCR leaves image-only text pages without a CPU OCR path | Xiaomi on GPU host covers them if the benchmark shows it reads prose; else `Needs extraction` and visible gap (F2) |
| Scope grows again (two corpora, resolver, GPU manager, LLM benchmark) with freeze 6 Dec | cut order in IMPLEMENTATION-PLAN v3 §3; never cut lineage, deterministic checks, abstain, scope filters |
| Chat modes / PTC unknown | B0 spike before any DSH config change |
| LLM choice open with 2.5 days left | benchmark is time-boxed (0.5 d); default if not finished = current local route, labelled "candidate, not benchmarked" |
| VRAM not released by a library | process-per-model + NVML verify + refuse-to-continue |
| Standards texts mostly unavailable | NOT_EVALUATED is a first-class, visible outcome |
| pdfplumber vs PyMuPDF-only decision | F1, owner decision O7 |

---

## 14. Decisions

### 14.1 Frozen (rev 5)
| # | Decision | Source |
|---|---|---|
| C1 | 16 GB VRAM host for GPU engines; laptop never runs them; replay with `mode=replay` | owner 2026-12-04 (rev 4) |
| C3 | Standards sources: project docs from notice folder; IRC:37-2018 and IRC:SP:84-2019 from Public.Resource.Org, stored privately | rev 4 |
| C4 | 473 facts = candidate gold; human verification deferred | rev 4 |
| C5 | RAG in scope; pgvector in the same Postgres; no Qdrant in MVP | rev 3/brief §3C |
| C6 | MVP extraction engines: Xiaomi OCR-0 (region) + Granite Docling 2B; OvisOCR and RapidOCR removed; no new OCR without benchmark | brief §2 |
| C7 | Two logical corpora (Project Evidence, Standards), shared infra, separate scopes; no blanket embedding of values/cells/drawings | brief §3 |
| C8 | Registration separate from ingestion; standards pipeline separate; incremental processing | brief §4 |
| C9 | Applicability resolver with MATCHED / NEEDS_REVIEW / NOT_EVALUATED; tools `dpr_standards_search`, `dpr_applicability`, `dpr_validate`; deterministic Python authoritative; LLM never approves rules | brief §5 |
| C10 | LLM configurable, not hardcoded; Qwen3.5-4B is a candidate only | brief §6 |
| C11 | Sequential GPU lifecycle manager, one worker at a time, verified VRAM release; EmbeddingGemma 2 on CPU | brief §7 |
| C12 | No marketplace dependency without clear advantage; Saarthi's own plugins for extraction/applicability/validation | brief §8 |
| C13 | No reranker in MVP (architect decision; reversible on eval evidence) | this revision |

### 14.2 Open
| # | Decision | Default until answered |
|---|---|---|
| O1 | PyMuPDF AGPL acceptance | private, non-distributed build |
| O2 | TCS coverage, intentional discontinuities, separate drawing register | TCS-05 Inconclusive |
| O3 | MoRTH edition | NOT_EVALUATED |
| O4 | Standards cited by Schedule D | resolver returns NEEDS_REVIEW |
| O5 | Expert confirmation of clauses/quotes/thresholds | cards draft; no MATCHED |
| O6 | Measured per-engine peak VRAM | recorded by GPU manager |
| ~~O7~~ | **Closed 13:14 IST:** PyMuPDF baseline + pdfplumber for table-geometry verification only (§4.1a) | - |
| **O8** | Where the LLM runs during the demo (GPU host vs laptop) and which server | decided by LLM benchmark; until then current local route |
| **O9** | LLM candidates besides Qwen3.5-4B | Qwen3.5-4B only |
| **O10** | Image-only pages without RapidOCR | **Xiaomi benchmark A4b decides** (owner 13:14). RapidOCR only with evidence |
| **O11** | Hindi/Gujarati: any documents in scope that need them? | detect + store `lang` only |
| ~~O12~~ | **Closed 13:14 IST:** Ask sidebar kept, secondary; evaluation workflow primary | - |
| **O13** | Which "three DSH chat modes" are meant (DSH-MODES.md §2) | no chat-mode configuration change |

---

## 15. Review findings: brief vs revision 4
| # | Finding | Severity | Handling |
|---|---|---|---|
| F1 | Brief Stage 1 names pdfplumber; rev 4 C2 says PyMuPDF only. pdfplumber also depends on pdfminer.six (second text engine) | Medium | O7; pdfplumber limited to table geometry; values still reconciled |
| F2 | Removing RapidOCR (CPU) and OvisOCR: Phase A benchmark facts sourced from those engines (via replayed review JSON `given` values) can no longer be produced live in the MVP; image-only report pages have no CPU path | Medium | results kept as history; EVALS re-baselines with Xiaomi/Granite only; O10 |
| F3 | Brief puts LLM user interaction in scope; rev 4 said "no chat sidebar" while the approved UI has an Ask sidebar | Low | O12; sidebar with citation guardrail |
| F4 | rev 4 table/formula chunks embedded cell-level content; brief forbids blanket embedding | Medium | removed; `table_summary` without values, optional |
| F5 | rev 4 had one RAG table; brief needs separate scopes and edition separation | High | two schemas, edition-pinned chunks |
| F6 | rev 4 GPU unload relied on `empty_cache()` + in-process assert | High | process-per-model + NVML verification |
| F7 | rev 4 stated "dsh-documents 0.9.3 is NOT on npm"; `@yadsh/dsh-documents@0.9.3` is on npm (scoped) | Low (doc error) | corrected §10.3 |
| F8 | Brief asks for chat-mode facts that no previous revision verified | Medium | B0 spike; nothing configured until done |
| F10 (rev 5.1) | Ovis was the primary engine for `formula` pages and the fallback for 7 router classes (router.py); removing it leaves formula pages without an engine | Medium | formula pages are a set in the A4b Xiaomi benchmark; until covered, text layer or Needs extraction |
| F9 | Brief and rev 4 agree on everything else (lineage, two modules, Postgres, EmbeddingGemma CPU, deterministic checks, local-only) | - | kept |

---

## 16. Handoff (rev 4 -> rev 5)
- **What changed:** engines narrowed to Xiaomi + Granite; pdfplumber added as cross-check; LLM visual stage added; RAG split into two corpora with a router and abstain; registration/ingestion split and incremental; standards pipeline + applicability resolver + tool split; LLM made a benchmarked config; GPU manager uses one process per model with verified release; schema extended to 26 tables in 3 schemas.
- **What did not change:** modules, rule tables, lineage chain, Postgres + pgvector, EmbeddingGemma 2 CPU, local-only, data rules, master untouched.
- **Still unverified:** DSH chat modes and PTC; full DSH build; per-engine VRAM; Xiaomi/Granite model ids and licences; pdfplumber licence check; EmbeddingGemma 2 CPU throughput; `simple` tsvector behaviour on clause ids; Hindi/Gujarati quality.
- **Next step:** IMPLEMENTATION-PLAN v3, task **B0** (DSH discovery, 2 h) in parallel with **A0** (schemas + migrations for §6).
