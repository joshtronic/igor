-- 010: spine state. Projects, work items, an append-only event log, handoffs
-- between stages, blind shadow votes and human approvals.
CREATE TABLE projects (
  repo TEXT PRIMARY KEY,
  onboarded_at TEXT,
  default_branch TEXT
);

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  repo TEXT NOT NULL,
  issue INTEGER NOT NULL,
  stage TEXT NOT NULL DEFAULT 'shaped'
    CHECK (stage IN ('shaped','tests_built','pr_open','you','merged','deployed','verified','done','parked')),
  origin TEXT NOT NULL DEFAULT 'started' CHECK (origin IN ('started','adopted')),
  branch TEXT,
  pr INTEGER,
  head_sha TEXT,
  rounds INTEGER NOT NULL DEFAULT 0,
  spend_usd REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  UNIQUE (repo, issue)
);

CREATE TABLE item_events (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  kind TEXT NOT NULL,
  detail TEXT,
  source TEXT NOT NULL DEFAULT 'igor' CHECK (source IN ('igor','github'))
);

CREATE TRIGGER item_events_no_update BEFORE UPDATE ON item_events
BEGIN SELECT RAISE(ABORT, 'item_events is append-only'); END;
CREATE TRIGGER item_events_no_delete BEFORE DELETE ON item_events
BEGIN SELECT RAISE(ABORT, 'item_events is append-only'); END;

CREATE TABLE handoffs (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  stage TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  body TEXT
);

CREATE TABLE shadow_decisions (
  id INTEGER PRIMARY KEY,
  repo TEXT NOT NULL,
  pr INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  suite TEXT,
  member TEXT,
  choice TEXT,
  confidence REAL,
  ledger_id INTEGER,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE approvals (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  sha TEXT NOT NULL,
  channel TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
