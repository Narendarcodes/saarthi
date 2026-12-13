-- Spec 03: new project flow. Each source document keeps how it was classified (by Saarthi or the officer),
-- and officer type changes go to the append-only review log as target_type 'document'.
ALTER TABLE core.source_documents ADD COLUMN IF NOT EXISTS classification jsonb;
ALTER TABLE validation.review_decisions DROP CONSTRAINT IF EXISTS review_decisions_target_type_check;
ALTER TABLE validation.review_decisions ADD CONSTRAINT review_decisions_target_type_check
  CHECK (target_type IN ('fact','finding','rule','clause','ask','document'));
