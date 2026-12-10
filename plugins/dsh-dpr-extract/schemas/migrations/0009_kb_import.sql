-- Spec 04: what Saarthi could and could not read from an imported standard (clauses, tables, equations, figure pages, embedder).
ALTER TABLE standards.editions ADD COLUMN IF NOT EXISTS parse_report jsonb;
