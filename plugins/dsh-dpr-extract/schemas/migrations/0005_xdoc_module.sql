-- Hyperion: cross-document rule module (XDOC-01, XDOC-02). Owner-approved 2026-12-05 23:31 IST.
ALTER TABLE validation.rules DROP CONSTRAINT IF EXISTS rules_module_check;
ALTER TABLE validation.rules ADD CONSTRAINT rules_module_check CHECK (module IN ('T2P','TCS','XDOC'));
