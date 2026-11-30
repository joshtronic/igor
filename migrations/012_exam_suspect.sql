-- 012: the exam flags (never zeroes) results whose agent diff touches the
-- grader's own machinery (see lib/exam-run.sh, Trust).
ALTER TABLE eval_results ADD COLUMN suspect INTEGER;
