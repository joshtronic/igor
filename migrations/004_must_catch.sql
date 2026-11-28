-- 004: asymmetric pass bar: misses on a suite's MUST_CATCH label.
ALTER TABLE eval_runs ADD COLUMN must_catch_missed INTEGER;
