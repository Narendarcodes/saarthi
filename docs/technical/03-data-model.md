# 03. Data model (PostgreSQL + pgvector)

Migrations live in `plugins/dsh-dpr-extract/schemas/migrations/`. Paths below are relative to that folder unless stated.

## 1. How migrations run

`db.migrate()` creates `public.schema_migrations(name, sha256, applied_at)`. It then applies every `*.sql` file in name order, each **once**, inside its own transaction. If a file that was already applied has changed, it raises `"migration <name> changed after it was applied; add a new migration instead"` (`sidecar/hyperion_extract/db.py:22-40`). Run it with `python -m hyperion_extract.cli migrate` (`sidecar/hyperion_extract/cli.py:74-75`). The connection uses `HYPERION_DSN` with a `dict_row` row factory (`db.py:15-19`).

Required extensions: `pgcrypto` (for `gen_random_uuid()`) and `vector` (`0001_core.sql:2-3`). The header says Postgres ≥ 16 (`0001_core.sql:1`). CI uses the `pgvector/pgvector:pg17` image (`.github/workflows/hyperion-ci.yml:76-77`).

## 2. Migrations in order

| # | File | What it does |
|---|---|---|
| 0001 | `0001_core.sql` | Extensions and schema `core`: projects, source_documents, document_revisions, ingestion_runs, page_classifications, extraction_runs, extracted_artifacts, engineering_facts (+ partial unique index), embedding_models, evidence_chunks (+ GIN on `tsv`), evidence_embeddings (+ HNSW cosine) |
| 0002 | `0002_standards.sql` | Schema `standards`: documents, editions, amendments, clauses, chunks (+ GIN), embeddings (+ HNSW) |
| 0003 | `0003_validation.sql` | Schema `validation`: rules, project_applicability, validation_runs, findings, retrieval_runs, evidence_links, review_decisions, lineage_events, report_snapshots; append-only triggers; lineage contract function and deferred constraint trigger |
| 0004 | `0004_views_grants.sql` | Views `core.fact_current`, `validation.finding_lineage`; role `hyperion_app` (NOLOGIN) with SELECT/INSERT/UPDATE, and UPDATE revoked on review_decisions and lineage_events |
| 0005 | `0005_xdoc_module.sql` | `validation.rules.module` check widened to `('T2P','TCS','XDOC')` |
| 0006 | `0006_supersede_runs.sql` | `validation.validation_runs.superseded_at timestamptz` + partial index `validation_runs_live_idx (project_id) WHERE superseded_at IS NULL` |
| 0007 | `0007_ask_log.sql` | `review_decisions.target_type` check gains `'ask'` |
| 0008 | `0008_project_setup.sql` | `core.source_documents.classification jsonb`; target_type check gains `'document'` |
| 0009 | `0009_kb_import.sql` | `standards.editions.parse_report jsonb` |
| 0010 | `0010_jobs.sql` | `core.jobs` + unique partial index `jobs_one_active (project_id, kind) WHERE state IN ('queued','running')`; grant to `hyperion_app` |
| 0011 | `0011_reviewer_id.sql` | `validation.review_decisions.reviewer_id text` (nullable) |

## 3. Schema `core`

| Table | Key columns | Constraints / notes | Source |
|---|---|---|---|
| `projects` | `id text PK`, `name`, `config jsonb`, `created_at` | | `0001_core.sql:6-7` |
| `source_documents` | `id uuid PK`, `project_id → projects`, `filename`, `doc_type`, `source_role` (default `consultant`), `format` (default `pdf`), `source`, `classification jsonb` (0008) | `UNIQUE (project_id, filename)` | `0001_core.sql:9-12`, `0008_project_setup.sql:3` |
| `document_revisions` | `id`, `source_document_id`, `revision_label`, `sha256 char(64) UNIQUE`, `bytes`, `page_count`, `registered_at`, `storage_uri`, `processing_status`, `superseded_by → document_revisions` | status ∈ registered, ingesting, ingested, failed; `storage_uri NOT LIKE 'http%'` | `0001_core.sql:14-20` |
| `ingestion_runs` | `id`, `revision_id`, `pipeline_version`, `started_at`, `finished_at`, `status` (running, ok, failed), `counts`, `warnings` | | `0001_core.sql:22-26` |
| `page_classifications` | PK `(revision_id, pdf_page_index)`, `printed_page_label`, `page_sha256`, `class`, `text_layer_usable`, `table_quality`, `needs_engine text[]`, `health jsonb`, `classifier_version` | `pdf_page_index >= 0` | `0001_core.sql:28-32` |
| `extraction_runs` | `id`, `revision_id`, `ingestion_run_id`, `stage`, `engine`, `engine_version`, `model_revision`, `params_hash`, `mode` (live, replay, mock), `source_run_id`, `host`, `device`, `peak_vram_mb`, `vram_released`, `vram_check` (default `not_run`), `status` (ok, failed, skipped), `error`, timestamps | `mode <> 'replay' OR source_run_id IS NOT NULL OR params_hash LIKE 'replay:%'` | `0001_core.sql:34-42` |
| `extracted_artifacts` | `id`, `run_id`, `revision_id`, `artifact_type`, `anchor jsonb`, `anchor_key`, `payload jsonb`, `payload_sha256` | `UNIQUE (revision_id, artifact_type, anchor_key, run_id)` | `0001_core.sql:44-48` |
| `engineering_facts` | `id`, `project_id`, `revision_id`, `fact_key`, `label`, `parameter_code`, `raw_value`, `raw_unit`, `normalized_value numeric`, `unit`, `pdf_page_index`, `printed_page_label`, `bbox real[]` (4 items), `char_start`, `char_end`, `artifact_id`, `engine`, `status`, `reason`, `corroborated`, `evidence jsonb`, `is_active`, `created_at` | status ∈ verified, ocr_sourced, conflict, unextracted, human_corrected; FK `(revision_id, pdf_page_index) → page_classifications`; **unique index `engineering_facts_active_key (revision_id, fact_key) WHERE is_active`** | `0001_core.sql:50-60` |
| `embedding_models` | `id text PK`, `name`, `revision`, `dims` (**must be 768**), `prompt_template`, `dtype`, `is_mock`, `created_at` | `CHECK (dims = 768)` | `0001_core.sql:62-64` |
| `evidence_chunks` | `id`, `project_id`, `revision_id`, `chunk_type` (narrative, section_context, table_summary), `text`, `heading_path`, `pdf_page_index`, `bbox`, `char_start`, `char_end`, `lang` (default `en`), `is_active`, `chunker_version`, `tsv` (generated `to_tsvector('simple', text)`) | GIN index `evidence_chunks_tsv` | `0001_core.sql:66-73` |
| `evidence_embeddings` | PK `(chunk_id, model_id)`, `embedding vector(768)` | `ON DELETE CASCADE` from chunk; HNSW `vector_cosine_ops` | `0001_core.sql:75-79` |
| `jobs` | `id`, `project_id`, `kind` (`setup_import` only), `state` (queued, running, done, failed, cancelled), `progress 0..100`, `message`, `args`, `result`, `cancel_requested`, `created_by`, `created_at`, `started_at`, `finished_at`, `heartbeat_at` | one active job per (project, kind) | `0010_jobs.sql:4-15` |

View `core.fact_current` = active facts whose revision is not superseded, joined with filename, revision label and revision SHA-256 (`0004_views_grants.sql:2-6`). Every rule module reads facts through this view (`sidecar/hyperion_extract/t2p.py:11-14`, `facts.py:47-53`).

Fact write pattern: `upsert_fact()` deactivates the previous active row for `(revision_id, fact_key)`, then inserts a new row and a `fact_reconciled` lineage event. History is kept, never overwritten (`sidecar/hyperion_extract/facts.py:22-32`). A manual correction is stored as `human_corrected` plus a `review_decisions` row (`facts.py:35-44`).

## 4. Schema `standards`

| Table | Key columns | Notes | Source |
|---|---|---|---|
| `documents` | `standard_id UNIQUE`, `title`, `issuer` (IRC, MoRTH, NHAI, BIS, other), `licence_note` | | `0002_standards.sql:4-6` |
| `editions` | `document_id`, `edition` (printed identity, e.g. `IRC:37-2018`), `revision_note`, `publication`, `source_url`, `revision_sha256 UNIQUE`, `bytes`, `page_count`, `status` (current, superseded, withdrawn), `supersedes`, `effective_from`, `storage_uri` (not http), `identity_verified_from`, `parse_report jsonb` (0009) | `UNIQUE (document_id, edition)` | `0002_standards.sql:8-16`, `0009_kb_import.sql:2` |
| `amendments` | `edition_id`, `amendment_no`, `date`, `revision_sha256`, `affects_clauses` | | `0002_standards.sql:18-20` |
| `clauses` | `edition_id`, `clause_no`, `parent_clause_no`, `depth`, `heading`, `heading_path`, `page`, `printed_page_label`, `text_sha256`, `has_table`, `has_formula`, `formula_text_layer_ok`, `amended_by`, `verification_status` (unverified, expert_confirmed), `applicability jsonb` | `UNIQUE (edition_id, clause_no)` | `0002_standards.sql:22-30` |
| `chunks` | `clause_id`, `edition_id`, `chunk_type` (clause_text, clause_table, clause_formula), `text`, `page`, `bbox`, `char_start`, `char_end`, `is_active`, `chunker_version`, `tsv` | GIN `standards_chunks_tsv` | `0002_standards.sql:32-39` |
| `embeddings` | PK `(chunk_id, model_id)`, `vector(768)` | HNSW cosine `standards_embeddings_hnsw` | `0002_standards.sql:41-45` |

## 5. Schema `validation`

| Table | Key columns | Constraints | Source |
|---|---|---|---|
| `rules` | PK `(id, version)`, `module` (T2P, TCS, XDOC after 0005), `title`, `card jsonb`, `card_sha256`, `code_ref`, `internal_consistency`, `clause_id`, `standard_id`, `edition`, `approval_status` (pending_expert_verification, expert_confirmed, rejected), `approved_by`, `approved_at` | a non-internal rule needs clause_id + standard_id + edition; `expert_confirmed` needs `approved_by` | `0003_validation.sql:4-13`, `0005_xdoc_module.sql:2-3` |
| `project_applicability` | `project_id`, `parameter_code`, `rule_id/version`, `clause_id`, `edition_id`, `outcome` (MATCHED, NEEDS_REVIEW, NOT_EVALUATED), `basis`, `reason` | MATCHED needs a clause | `0003_validation.sql:15-22` |
| `validation_runs` | `project_id`, `module`, `module_version`, `rule_id/version`, `applicability_id`, `input_fact_ids uuid[]`, `computed jsonb`, `result_state` (Passed, Failed, Review required, Inconclusive, Not applicable, Not evaluated), `started_at`, `superseded_at` (0006) | FK to rules | `0003_validation.sql:24-31`, `0006_supersede_runs.sql:3-4` |
| `findings` | `validation_run_id`, `severity` (info, warning, error), `state`, `message`, `observation_text`, `review_status` (open, accepted, modified, rejected), `created_at` | lineage trigger | `0003_validation.sql:33-37` |
| `retrieval_runs` | `project_id`, `corpus` (evidence, standards), `route`, `query`, `normalised_query`, `filters`, `model_ids`, `top_k`, `results jsonb`, `abstained`, `latency_ms` | every search is logged | `0003_validation.sql:39-43` |
| `evidence_links` | `finding_id`, exactly one of `fact_id` / `chunk_id` / `clause_id`, `role` (lhs, rhs, input, clause, retrieval), `retrieval_run_id` | `num_nonnulls(...) = 1` | `0003_validation.sql:45-49` |
| `review_decisions` | `target_type` (fact, finding, rule, clause, ask, document), `target_id text`, `action` (accept, modify, reject, comment), `previous_value`, `corrected_value`, `reviewer`, `reviewer_id` (0011), `reason`, `created_at` | append-only trigger | `0003_validation.sql:51-54`, `0007`, `0008`, `0011` |
| `lineage_events` | `project_id`, `event_type`, `subject_type`, `subject_id`, `parent_ids text[]`, `payload`, `created_at` | append-only trigger | `0003_validation.sql:56-59` |
| `report_snapshots` | `project_id`, `finding_ids uuid[]`, `payload`, `payload_sha256` | no writer found in the sidecar at `bf1a2dec78` (grep for `report_snapshots` in `hyperion_extract/` finds only the migration): **UNVERIFIED usage** | `0003_validation.sql:61-63` |

### 5.1 Triggers and functions
* `validation.no_update()` raises `'<table> is append-only'`. It is attached `BEFORE UPDATE OR DELETE` to `review_decisions` and `lineage_events` (`0003_validation.sql:65-69`).
* `validation.check_finding_lineage(fid)` returns `'missing fact link'` or `'missing clause link'` (the clause link is needed only for non-internal-consistency rules), else NULL (`0003_validation.sql:72-78`).
* `findings_lineage` is a `CONSTRAINT TRIGGER AFTER INSERT ... DEFERRABLE INITIALLY DEFERRED`. It raises `lineage contract violated` at commit (`0003_validation.sql:80-86`).

### 5.2 View `validation.finding_lineage`
One row per (finding, evidence fact): state, severity, message, rule id/version, approval, internal_consistency, standard, edition, clause number and page, filename, revision label and SHA, page index, printed label, label, raw and normalised value, unit, bbox, fact status, engine, extraction mode, and applicability outcome (`0004_views_grants.sql:9-26`).

## 6. Indexes (complete list from migrations)

| Index | Table | Kind | Source |
|---|---|---|---|
| `engineering_facts_active_key` | `core.engineering_facts (revision_id, fact_key) WHERE is_active` | unique partial | `0001_core.sql:60` |
| `evidence_chunks_tsv` | `core.evidence_chunks (tsv)` | GIN | `0001_core.sql:73` |
| `evidence_embeddings_hnsw` | `core.evidence_embeddings (embedding vector_cosine_ops)` | HNSW | `0001_core.sql:79` |
| `standards_chunks_tsv` | `standards.chunks (tsv)` | GIN | `0002_standards.sql:39` |
| `standards_embeddings_hnsw` | `standards.embeddings (embedding vector_cosine_ops)` | HNSW | `0002_standards.sql:45` |
| `validation_runs_live_idx` | `validation.validation_runs (project_id) WHERE superseded_at IS NULL` | partial | `0006_supersede_runs.sql:4` |
| `jobs_one_active` | `core.jobs (project_id, kind) WHERE state IN ('queued','running')` | unique partial | `0010_jobs.sql:14` |

Unique constraints and primary keys create further implicit indexes. No HNSW parameters (`m`, `ef_construction`) are set, so pgvector defaults apply.

## 7. Data that is not in Postgres

| Data | Location | Source |
|---|---|---|
| Source PDFs and workbooks | local disk path in `storage_uri` | `registry.py:77-79` |
| BOQ check snapshots and checks workbooks | `HYPERION_BOQ_DIR` (default `~/.saarthi/boq`) | `sidecar/hyperion_extract/boq.py:8-9`, `377-392` |
| Users (scrypt hashes) | `HYPERION_USERS_FILE` (default `~/.saarthi-users.json`) | `ui/workbench/server/auth.mjs:1-4`, `21` |
| Settings | `HYPERION_SETTINGS_FILE` (default `~/.saarthi-settings.json`, mode 600) | `ui/workbench/server/settings.mjs:1-5` |
| Credentials (API keys) | env, or `HYPERION_CREDENTIALS_FILE` (default `~/.saarthi-credentials.json`, mode 600) | `ui/workbench/server/credentials.mjs:1-11` |
| Sessions | process memory (a restart signs everyone out) | `auth.mjs:4`, `17-19` |
| Upload status | process memory | `ui/workbench/server/upload.mjs:9-10` |
| Workbench snapshot (static mode) | `ui/workbench/public/data/hyperion-workbench.json` (git-ignored per README) | `plugins/dsh-dpr-extract/README.md` A8/A9 quick start |
