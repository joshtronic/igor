-- 002: prompt versions are per (suite, hash); sign-off binds the exact
-- config (adapter, model, effort) whose test-split run passed.
CREATE TABLE prompt_versions_new(
  suite TEXT NOT NULL,
  hash TEXT NOT NULL,
  path TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('unproven','apprentice','trusted')),
  signed_off_at TEXT,
  graded_tasks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY(suite, hash)
);
INSERT INTO prompt_versions_new SELECT suite, hash, path, state, signed_off_at, graded_tasks, created_at FROM prompt_versions;
DROP TABLE prompt_versions;
ALTER TABLE prompt_versions_new RENAME TO prompt_versions;

CREATE TABLE prompt_signoffs(
  suite TEXT NOT NULL,
  hash TEXT NOT NULL,
  adapter TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  run_id INTEGER NOT NULL REFERENCES eval_runs(id),
  signed_off_at TEXT NOT NULL,
  PRIMARY KEY(suite, hash, adapter, model, effort)
);
