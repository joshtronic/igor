-- 006: deterministic rules ahead of the judge.
ALTER TABLE eval_results ADD COLUMN decided_by TEXT;
ALTER TABLE eval_runs ADD COLUMN ruled INTEGER;
ALTER TABLE eval_runs ADD COLUMN judge_score REAL;
