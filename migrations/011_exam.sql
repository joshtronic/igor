-- 011: the exam (KIND=turn). Per-result partial credit and effort, and the
-- burst length a config ran with.
ALTER TABLE eval_runs ADD COLUMN burst INTEGER;
ALTER TABLE eval_results ADD COLUMN completion REAL;
ALTER TABLE eval_results ADD COLUMN finished INTEGER;
ALTER TABLE eval_results ADD COLUMN turns INTEGER;
ALTER TABLE eval_results ADD COLUMN bursts INTEGER;
ALTER TABLE eval_results ADD COLUMN wall_ms INTEGER;
ALTER TABLE eval_results ADD COLUMN cost_usd REAL;
ALTER TABLE eval_results ADD COLUMN diff_lines INTEGER;
ALTER TABLE eval_results ADD COLUMN diff_files INTEGER;
ALTER TABLE eval_results ADD COLUMN scope_creep_files INTEGER;
ALTER TABLE eval_results ADD COLUMN size TEXT;
ALTER TABLE eval_results ADD COLUMN base_tree TEXT;
ALTER TABLE eval_results ADD COLUMN outcome TEXT;
