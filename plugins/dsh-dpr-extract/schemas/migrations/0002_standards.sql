-- Hyperion A0: Standards Corpus (tables 11-16). Content stays in the local DB; never git.
CREATE SCHEMA IF NOT EXISTS standards;

CREATE TABLE standards.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), standard_id text NOT NULL UNIQUE, title text NOT NULL,
  issuer text NOT NULL CHECK (issuer IN ('IRC','MoRTH','NHAI','BIS','other')), licence_note text NOT NULL);

CREATE TABLE standards.editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), document_id uuid NOT NULL REFERENCES standards.documents(id),
  edition text NOT NULL,                 -- printed identity (e.g. IRC:37-2018), never the URL filename
  revision_note text, publication text, source_url text NOT NULL, revision_sha256 char(64) NOT NULL UNIQUE,
  bytes bigint NOT NULL, page_count int NOT NULL,
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current','superseded','withdrawn')),
  supersedes uuid REFERENCES standards.editions(id), effective_from date, storage_uri text NOT NULL,
  identity_verified_from text NOT NULL,  -- where the edition identity was read (page/text)
  UNIQUE (document_id, edition), CHECK (storage_uri NOT LIKE 'http%'));

CREATE TABLE standards.amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), edition_id uuid NOT NULL REFERENCES standards.editions(id),
  amendment_no text NOT NULL, date date, revision_sha256 char(64), affects_clauses text[] NOT NULL DEFAULT '{}');

CREATE TABLE standards.clauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), edition_id uuid NOT NULL REFERENCES standards.editions(id),
  clause_no text NOT NULL, parent_clause_no text, depth int NOT NULL, heading text, heading_path text[] NOT NULL DEFAULT '{}',
  page int NOT NULL, printed_page_label text, text_sha256 char(64) NOT NULL,
  has_table boolean NOT NULL DEFAULT false, has_formula boolean NOT NULL DEFAULT false,
  formula_text_layer_ok boolean,         -- false: equation body not in the text layer (Needs extraction)
  amended_by uuid REFERENCES standards.amendments(id),
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','expert_confirmed')),
  applicability jsonb, UNIQUE (edition_id, clause_no));

CREATE TABLE standards.chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clause_id uuid NOT NULL REFERENCES standards.clauses(id),
  edition_id uuid NOT NULL REFERENCES standards.editions(id),
  chunk_type text NOT NULL CHECK (chunk_type IN ('clause_text','clause_table','clause_formula')),
  text text NOT NULL, page int NOT NULL, bbox real[], char_start int, char_end int,
  is_active boolean NOT NULL DEFAULT true, chunker_version text NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED);
CREATE INDEX standards_chunks_tsv ON standards.chunks USING gin (tsv);

CREATE TABLE standards.embeddings (
  chunk_id uuid NOT NULL REFERENCES standards.chunks(id) ON DELETE CASCADE,
  model_id text NOT NULL REFERENCES core.embedding_models(id), embedding vector(768) NOT NULL,
  PRIMARY KEY (chunk_id, model_id));
CREATE INDEX standards_embeddings_hnsw ON standards.embeddings USING hnsw (embedding vector_cosine_ops);
