-- Spec 02 AC2.11: Ask questions and their answers are kept in the append-only review log
-- (target_type 'ask', target_id = project). Existing rows are unchanged; only the allowed target types grow.
ALTER TABLE validation.review_decisions DROP CONSTRAINT IF EXISTS review_decisions_target_type_check;
ALTER TABLE validation.review_decisions ADD CONSTRAINT review_decisions_target_type_check
  CHECK (target_type IN ('fact','finding','rule','clause','ask'));
