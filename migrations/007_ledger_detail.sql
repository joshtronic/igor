-- 007: keep each call's detail (the provider's own error message on failure).
ALTER TABLE ledger ADD COLUMN detail TEXT;
