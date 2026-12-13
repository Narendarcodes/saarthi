-- Spec 08 T8.7: writes carry the session user. reviewer stays the display name the trail shows; reviewer_id is the
-- signed-in account's stable id (username) when sign-in is on, NULL when it is off (HYPERION_REVIEWER fallback).
ALTER TABLE validation.review_decisions ADD COLUMN IF NOT EXISTS reviewer_id text;
