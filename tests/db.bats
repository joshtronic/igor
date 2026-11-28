#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/db.sh"
  igor_load_config
}

latest() { ls "$IGOR_ROOT"/migrations/[0-9][0-9][0-9]_*.sql | wc -l | tr -d ' '; }

@test "migrate brings the schema to the latest version" {
  db_migrate
  run db_query "SELECT version FROM schema_version"
  [ "$status" -eq 0 ]
  [ "$(jq -c . <<<"$output")" = "[{\"version\":$(latest)}]" ]
}

@test "migrate twice is a no-op" {
  db_migrate
  db_exec "INSERT INTO ledger(started_at,adapter,model,role,timeout_s) VALUES ('t','fake','m','r',60)"
  run db_migrate
  [ "$status" -eq 0 ]
  [ "$(db_query 'SELECT version FROM schema_version' | jq '.[0].version')" -eq "$(latest)" ]
  [ "$(db_query 'SELECT count(*) AS n FROM ledger' | jq '.[0].n')" -eq 1 ]
}

@test "db_quote survives quotes" {
  db_migrate
  local role
  role=$(db_quote "it's \"x\"")
  db_exec "INSERT INTO ledger(started_at,adapter,model,role,timeout_s) VALUES ('t','fake','m',$role,60)"
  [ "$(db_query 'SELECT role FROM ledger' | jq -r '.[0].role')" = "it's \"x\"" ]
}

@test "empty query result is an empty array" {
  db_migrate
  [ "$(db_query 'SELECT * FROM ledger' | jq -c .)" = '[]' ]
}

@test "bad SQL dies non-zero" {
  db_migrate
  run db_exec "SELEKT nonsense"
  [ "$status" -ne 0 ]
}
