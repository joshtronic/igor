-- 008: tail latency, error rate, bootstrap interval, budget verdict.
ALTER TABLE eval_runs ADD COLUMN latency_ms_p95 INTEGER;
ALTER TABLE eval_runs ADD COLUMN error_rate REAL;
ALTER TABLE eval_runs ADD COLUMN ci_low REAL;
ALTER TABLE eval_runs ADD COLUMN ci_high REAL;
ALTER TABLE eval_runs ADD COLUMN budget_fail TEXT;
