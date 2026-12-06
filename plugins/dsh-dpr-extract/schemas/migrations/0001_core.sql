-- Hyperion A0: core schema (ARCHITECTURE rev 5.1 §6, tables 1-10, 17). Postgres >= 16.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS core;

CREATE TABLE core.projects (
  id text PRIMARY KEY, name text NOT NULL, config jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE core.source_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  filename text NOT NULL, doc_type text NOT NULL, source_role text NOT NULL DEFAULT 'consultant',
  format text NOT NULL DEFAULT 'pdf', source text, UNIQUE (project_id, filename));

CREATE TABLE core.document_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_document_id uuid NOT NULL REFERENCES core.source_documents(id),
  revision_label text NOT NULL, sha256 char(64) NOT NULL UNIQUE, bytes bigint NOT NULL, page_count int NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(), storage_uri text NOT NULL,
  processing_status text NOT NULL DEFAULT 'registered' CHECK (processing_status IN ('registered','ingesting','ingested','failed')),
  superseded_by uuid REFERENCES core.document_revisions(id),
  CHECK (storage_uri NOT LIKE 'http%'));  -- local only, never a remote/git URL

CREATE TABLE core.ingestion_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision_id uuid NOT NULL REFERENCES core.document_revisions(id),
  pipeline_version text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed')),
  counts jsonb NOT NULL DEFAULT '{}', warnings jsonb NOT NULL DEFAULT '[]');

CREATE TABLE core.page_classifications (
  revision_id uuid NOT NULL REFERENCES core.document_revisions(id), pdf_page_index int NOT NULL CHECK (pdf_page_index >= 0),
  printed_page_label text, page_sha256 char(64) NOT NULL, class text NOT NULL, text_layer_usable boolean NOT NULL,
  table_quality text, needs_engine text[] NOT NULL DEFAULT '{}', health jsonb NOT NULL DEFAULT '{}',
  classifier_version text NOT NULL, PRIMARY KEY (revision_id, pdf_page_index));

CREATE TABLE core.extraction_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision_id uuid NOT NULL REFERENCES core.document_revisions(id),
  ingestion_run_id uuid REFERENCES core.ingestion_runs(id), stage text NOT NULL, engine text NOT NULL,
  engine_version text NOT NULL, model_revision text, params_hash text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('live','replay','mock')), source_run_id uuid REFERENCES core.extraction_runs(id),
  host text, device text, peak_vram_mb int, vram_released boolean, vram_check text NOT NULL DEFAULT 'not_run',
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','failed','skipped')), error text,
  started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  CHECK (mode <> 'replay' OR source_run_id IS NOT NULL OR params_hash LIKE 'replay:%'));

CREATE TABLE core.extracted_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL REFERENCES core.extraction_runs(id),
  revision_id uuid NOT NULL REFERENCES core.document_revisions(id), artifact_type text NOT NULL,
  anchor jsonb NOT NULL, anchor_key text NOT NULL, payload jsonb NOT NULL, payload_sha256 char(64) NOT NULL,
  UNIQUE (revision_id, artifact_type, anchor_key, run_id));

CREATE TABLE core.engineering_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  revision_id uuid NOT NULL REFERENCES core.document_revisions(id), fact_key text NOT NULL,
  label text NOT NULL, parameter_code text NOT NULL, raw_value text, raw_unit text, normalized_value numeric, unit text,
  pdf_page_index int NOT NULL, printed_page_label text, bbox real[] CHECK (bbox IS NULL OR array_length(bbox,1) = 4),
  char_start int, char_end int, artifact_id uuid REFERENCES core.extracted_artifacts(id),
  engine text, status text NOT NULL CHECK (status IN ('verified','ocr_sourced','conflict','unextracted','human_corrected')),
  reason text, corroborated boolean NOT NULL DEFAULT false, evidence jsonb NOT NULL DEFAULT '[]',
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (revision_id, pdf_page_index) REFERENCES core.page_classifications(revision_id, pdf_page_index));
CREATE UNIQUE INDEX engineering_facts_active_key ON core.engineering_facts (revision_id, fact_key) WHERE is_active;

CREATE TABLE core.embedding_models (
  id text PRIMARY KEY, name text NOT NULL, revision text NOT NULL, dims int NOT NULL CHECK (dims = 768),
  prompt_template text, dtype text, is_mock boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE core.evidence_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  revision_id uuid NOT NULL REFERENCES core.document_revisions(id),
  chunk_type text NOT NULL CHECK (chunk_type IN ('narrative','section_context','table_summary')),
  text text NOT NULL, heading_path text[] NOT NULL DEFAULT '{}', pdf_page_index int NOT NULL, bbox real[],
  char_start int, char_end int, lang text NOT NULL DEFAULT 'en', is_active boolean NOT NULL DEFAULT true,
  chunker_version text NOT NULL, tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED);
CREATE INDEX evidence_chunks_tsv ON core.evidence_chunks USING gin (tsv);

CREATE TABLE core.evidence_embeddings (
  chunk_id uuid NOT NULL REFERENCES core.evidence_chunks(id) ON DELETE CASCADE,
  model_id text NOT NULL REFERENCES core.embedding_models(id), embedding vector(768) NOT NULL,
  PRIMARY KEY (chunk_id, model_id));
CREATE INDEX evidence_embeddings_hnsw ON core.evidence_embeddings USING hnsw (embedding vector_cosine_ops);
