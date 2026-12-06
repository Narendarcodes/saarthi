-- Hyperion A0: validation schema (tables 18-26). Lineage contract: ARCHITECTURE §12a.
CREATE SCHEMA IF NOT EXISTS validation;

CREATE TABLE validation.rules (
  id text NOT NULL, version text NOT NULL, module text NOT NULL CHECK (module IN ('T2P','TCS')),
  title text NOT NULL, card jsonb NOT NULL, card_sha256 char(64) NOT NULL, code_ref text NOT NULL,
  internal_consistency boolean NOT NULL, clause_id uuid REFERENCES standards.clauses(id),
  standard_id text, edition text,
  approval_status text NOT NULL DEFAULT 'pending_expert_verification'
    CHECK (approval_status IN ('pending_expert_verification','expert_confirmed','rejected')),
  approved_by text, approved_at timestamptz, PRIMARY KEY (id, version),
  CHECK (internal_consistency OR (clause_id IS NOT NULL AND standard_id IS NOT NULL AND edition IS NOT NULL)),
  CHECK (approval_status <> 'expert_confirmed' OR approved_by IS NOT NULL));

CREATE TABLE validation.project_applicability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  parameter_code text, rule_id text NOT NULL, rule_version text NOT NULL, clause_id uuid REFERENCES standards.clauses(id),
  edition_id uuid REFERENCES standards.editions(id),
  outcome text NOT NULL CHECK (outcome IN ('MATCHED','NEEDS_REVIEW','NOT_EVALUATED')),
  basis jsonb NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (rule_id, rule_version) REFERENCES validation.rules(id, version),
  CHECK (outcome <> 'MATCHED' OR clause_id IS NOT NULL));

CREATE TABLE validation.validation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  module text NOT NULL, module_version text NOT NULL, rule_id text NOT NULL, rule_version text NOT NULL,
  applicability_id uuid REFERENCES validation.project_applicability(id), input_fact_ids uuid[] NOT NULL DEFAULT '{}',
  computed jsonb NOT NULL DEFAULT '{}',
  result_state text NOT NULL CHECK (result_state IN ('Passed','Failed','Review required','Inconclusive','Not applicable','Not evaluated')),
  started_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (rule_id, rule_version) REFERENCES validation.rules(id, version));

CREATE TABLE validation.findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), validation_run_id uuid NOT NULL REFERENCES validation.validation_runs(id),
  severity text NOT NULL CHECK (severity IN ('info','warning','error')), state text NOT NULL, message text NOT NULL,
  observation_text text, review_status text NOT NULL DEFAULT 'open' CHECK (review_status IN ('open','accepted','modified','rejected')),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE validation.retrieval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text, corpus text NOT NULL CHECK (corpus IN ('evidence','standards')),
  route text NOT NULL, query text NOT NULL, normalised_query text NOT NULL, filters jsonb NOT NULL DEFAULT '{}',
  model_ids text[] NOT NULL DEFAULT '{}', top_k int NOT NULL, results jsonb NOT NULL, abstained boolean NOT NULL,
  latency_ms jsonb, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE validation.evidence_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), finding_id uuid NOT NULL REFERENCES validation.findings(id),
  fact_id uuid REFERENCES core.engineering_facts(id), chunk_id uuid, clause_id uuid REFERENCES standards.clauses(id),
  role text NOT NULL CHECK (role IN ('lhs','rhs','input','clause','retrieval')), retrieval_run_id uuid REFERENCES validation.retrieval_runs(id),
  CHECK (num_nonnulls(fact_id, chunk_id, clause_id) = 1));

CREATE TABLE validation.review_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), target_type text NOT NULL CHECK (target_type IN ('fact','finding','rule','clause')),
  target_id text NOT NULL, action text NOT NULL CHECK (action IN ('accept','modify','reject','comment')),
  previous_value jsonb, corrected_value jsonb, reviewer text NOT NULL, reason text, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE validation.lineage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text, event_type text NOT NULL, subject_type text NOT NULL,
  subject_id text NOT NULL, parent_ids text[] NOT NULL DEFAULT '{}', payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE validation.report_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES core.projects(id),
  created_at timestamptz NOT NULL DEFAULT now(), finding_ids uuid[] NOT NULL, payload jsonb NOT NULL, payload_sha256 char(64) NOT NULL);

-- Append-only guards
CREATE FUNCTION validation.no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER review_decisions_append_only BEFORE UPDATE OR DELETE ON validation.review_decisions FOR EACH ROW EXECUTE FUNCTION validation.no_update();
CREATE TRIGGER lineage_events_append_only BEFORE UPDATE OR DELETE ON validation.lineage_events FOR EACH ROW EXECUTE FUNCTION validation.no_update();

-- Lineage contract (§12a): a finding needs >= 1 fact link, and a clause link unless its rule is internal-consistency.
CREATE FUNCTION validation.check_finding_lineage(fid uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM validation.evidence_links l WHERE l.finding_id = fid AND l.fact_id IS NOT NULL) THEN 'missing fact link'
    WHEN NOT r.internal_consistency AND NOT EXISTS (SELECT 1 FROM validation.evidence_links l WHERE l.finding_id = fid AND l.clause_id IS NOT NULL) THEN 'missing clause link'
    ELSE NULL END
  FROM validation.findings f JOIN validation.validation_runs v ON v.id = f.validation_run_id
  JOIN validation.rules r ON (r.id, r.version) = (v.rule_id, v.rule_version) WHERE f.id = fid $$;

CREATE FUNCTION validation.enforce_finding_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN msg := validation.check_finding_lineage(NEW.id);
  IF msg IS NOT NULL THEN RAISE EXCEPTION 'lineage contract violated for finding %: %', NEW.id, msg; END IF;
  RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER findings_lineage AFTER INSERT ON validation.findings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validation.enforce_finding_lineage();
