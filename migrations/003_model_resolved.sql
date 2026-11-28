-- 003: record the model id that actually answered (aliases drift over time).
ALTER TABLE ledger ADD COLUMN model_resolved TEXT;
ALTER TABLE eval_runs ADD COLUMN model_resolved TEXT;
