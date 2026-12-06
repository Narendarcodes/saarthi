-- Hyperion A0: views and grants.
CREATE VIEW core.fact_current AS
  SELECT f.*, d.filename, r.revision_label, r.sha256 AS revision_sha256
  FROM core.engineering_facts f JOIN core.document_revisions r ON r.id = f.revision_id
  JOIN core.source_documents d ON d.id = r.source_document_id
  WHERE f.is_active AND r.superseded_by IS NULL;

-- One row per (finding, evidence fact): document -> revision -> page -> value -> run -> rule -> clause/edition.
CREATE VIEW validation.finding_lineage AS
  SELECT fi.id AS finding_id, fi.state, fi.severity, fi.message,
         v.rule_id, v.rule_version, ru.approval_status AS rule_approval, ru.internal_consistency,
         ru.standard_id, ru.edition, c.clause_no, c.page AS clause_page,
         sd.filename, dr.revision_label, dr.sha256 AS revision_sha256,
         ef.pdf_page_index, ef.printed_page_label, ef.label, ef.raw_value, ef.normalized_value, ef.unit, ef.bbox,
         ef.status AS fact_status, ef.engine, er.mode AS extraction_mode, pa.outcome AS applicability
  FROM validation.findings fi
  JOIN validation.validation_runs v ON v.id = fi.validation_run_id
  JOIN validation.rules ru ON (ru.id, ru.version) = (v.rule_id, v.rule_version)
  LEFT JOIN standards.clauses c ON c.id = ru.clause_id
  LEFT JOIN validation.project_applicability pa ON pa.id = v.applicability_id
  JOIN validation.evidence_links l ON l.finding_id = fi.id AND l.fact_id IS NOT NULL
  JOIN core.engineering_facts ef ON ef.id = l.fact_id
  JOIN core.document_revisions dr ON dr.id = ef.revision_id
  JOIN core.source_documents sd ON sd.id = dr.source_document_id
  LEFT JOIN core.extracted_artifacts ea ON ea.id = ef.artifact_id
  LEFT JOIN core.extraction_runs er ON er.id = ea.run_id;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hyperion_app') THEN CREATE ROLE hyperion_app NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA core, standards, validation TO hyperion_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA core, standards, validation TO hyperion_app;
REVOKE UPDATE ON validation.review_decisions, validation.lineage_events FROM hyperion_app;
