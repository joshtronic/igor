-- 005: keep the model's raw answer alongside the decided one (after escalation).
ALTER TABLE eval_results ADD COLUMN raw_got TEXT;
