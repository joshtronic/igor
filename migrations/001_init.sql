-- 001_init: core state for M1a.
CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL);

-- One row per model invocation. Started before the call, finished after.
-- An open row past its timeout is an alarm (ledger_check): the ledger fails closed.
CREATE TABLE ledger(
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  adapter TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT,
  role TEXT NOT NULL,
  ref TEXT,
  ok INTEGER,
  kind TEXT,
  cost_usd REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER,
  plan TEXT,
  pid INTEGER,
  timeout_s INTEGER NOT NULL
);

CREATE TABLE prompt_versions(
  hash TEXT PRIMARY KEY,
  suite TEXT NOT NULL,
  path TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('unproven','apprentice','trusted')),
  signed_off_at TEXT,
  graded_tasks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE eval_runs(
  id INTEGER PRIMARY KEY,
  suite TEXT NOT NULL,
  prompt_hash TEXT NOT NULL,
  adapter TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT,
  split TEXT NOT NULL,
  repeats INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  score REAL,
  passed INTEGER,
  cost_usd REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms_p50 INTEGER
);

CREATE TABLE eval_results(
  run_id INTEGER NOT NULL REFERENCES eval_runs(id),
  case_id TEXT NOT NULL,
  repeat INTEGER NOT NULL,
  expected TEXT,
  got TEXT,
  correct INTEGER,
  confidence REAL,
  cached INTEGER NOT NULL,
  PRIMARY KEY(run_id, case_id, repeat)
);
