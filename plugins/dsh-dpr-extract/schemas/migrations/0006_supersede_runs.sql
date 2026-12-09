-- P0-1: a new dpr_validate pass supersedes the previous pass instead of appending to it.
-- Superseded runs and their findings stay for lineage and audit; reads show only live ones.
ALTER TABLE validation.validation_runs ADD COLUMN IF NOT EXISTS superseded_at timestamptz;
CREATE INDEX IF NOT EXISTS validation_runs_live_idx ON validation.validation_runs (project_id) WHERE superseded_at IS NULL;
-- Backfill: for runs stored before this migration, keep only the newest copy of each (rule, version, message).
WITH ranked AS (
  SELECT v.id, row_number() OVER (PARTITION BY v.project_id, v.rule_id, v.rule_version, coalesce(f.message, v.result_state)
                                  ORDER BY v.started_at DESC, v.id DESC) rn
  FROM validation.validation_runs v LEFT JOIN validation.findings f ON f.validation_run_id = v.id)
UPDATE validation.validation_runs v SET superseded_at = now() FROM ranked r WHERE r.id = v.id AND r.rn > 1;
