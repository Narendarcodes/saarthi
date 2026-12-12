-- Spec 08 T8.4: background jobs for work that takes more than ~2 s (first kind: setup_import).
-- One queued/running job per project and kind. cancel_requested is the cancel signal the runner polls;
-- heartbeat_at lets a new job replace one whose runner died (server restart) instead of blocking forever.
CREATE TABLE IF NOT EXISTS core.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL REFERENCES core.projects(id),
  kind text NOT NULL CHECK (kind IN ('setup_import')),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','cancelled')),
  progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  message text, args jsonb NOT NULL DEFAULT '{}', result jsonb,
  cancel_requested boolean NOT NULL DEFAULT false,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz, finished_at timestamptz, heartbeat_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_active ON core.jobs (project_id, kind) WHERE state IN ('queued','running');
GRANT SELECT, INSERT, UPDATE ON core.jobs TO hyperion_app;
