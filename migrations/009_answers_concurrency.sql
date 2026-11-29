-- 009: decisions per run and the concurrency it ran at (latency is only
-- comparable across runs at the same concurrency).
ALTER TABLE eval_runs ADD COLUMN answers INTEGER;
ALTER TABLE eval_runs ADD COLUMN concurrency INTEGER;
