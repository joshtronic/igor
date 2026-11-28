#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db ledger labels model eval; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
  SUITE="$BATS_TEST_TMPDIR/toy"
  cp -R "$IGOR_ROOT/tests/fixtures/evals/toy" "$SUITE"
  export FAKE_CHOICE=low
}

ledger_rows() { db_query "SELECT count(*) AS n FROM ledger" | jq '.[0].n'; }
run_field() { db_query "SELECT $1 FROM eval_runs WHERE id=$2" | jq -r ".[0].$1"; }

@test "run scores against labels" {
  eval_run "$SUITE" dev fake:a
  [ "$(run_field score 1)" = 0.75 ]
  [ "$(run_field passed 1)" = 1 ]
}

@test "repeats multiply results" {
  eval_run "$SUITE" dev fake:a
  [ "$(db_query 'SELECT count(*) AS n FROM eval_results WHERE run_id=1' | jq '.[0].n')" -eq 12 ]
}

@test "second identical run is fully cached" {
  eval_run "$SUITE" dev fake:a
  before=$(ledger_rows)
  eval_run "$SUITE" dev fake:a
  [ "$(ledger_rows)" -eq "$before" ]
  [ "$(db_query 'SELECT min(cached) AS c FROM eval_results WHERE run_id=2' | jq '.[0].c')" -eq 1 ]
  [ "$(run_field score 2)" = 0.75 ]
}

@test "editing prompt.md busts the cache" {
  eval_run "$SUITE" dev fake:a
  before=$(ledger_rows)
  echo "Be careful." >> "$SUITE/prompt.md"
  eval_run "$SUITE" dev fake:a
  [ "$(ledger_rows)" -gt "$before" ]
}

@test "a different adapter version busts the cache" {
  eval_run "$SUITE" dev fake:a
  before=$(ledger_rows)
  FAKE_VERSION=fake-2 eval_run "$SUITE" dev fake:a
  [ "$(ledger_rows)" -gt "$before" ]
}

@test "two labelers is an error" {
  printf '{"id":"c1","split":"dev","labeler":"other","answer":"low"}\n' >> "$SUITE/labels.jsonl"
  run eval_run "$SUITE" dev fake:a
  [ "$status" -ne 0 ]
  [[ "$output" == *other* ]]
}

@test "a failed repeat fails the run even at a high score" {
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.5/' "$SUITE/suite.conf"
  export FAKE_FAIL_ON="change 4"
  eval_run "$SUITE" dev fake:a
  [ "$(run_field score 1)" = 0.75 ]
  [ "$(run_field passed 1)" = 0 ]
}

@test "report marks cheapest passing config" {
  export FAKE_COST_a=0.02 FAKE_COST_b=0.01
  eval_run "$SUITE" dev
  run eval_report "$SUITE"
  [ "$status" -eq 0 ]
  [[ "$(grep 'fake:b' <<<"$output")" == *"cheapest passing"* ]]
  [[ "$(grep 'fake:a' <<<"$output")" != *"cheapest passing"* ]]
}

@test "case data and labels come from IGOR_EVAL_DATA_DIR when set" {
  DATA="$BATS_TEST_TMPDIR/data"; mkdir -p "$DATA/toy"
  command mv "$SUITE/cases.jsonl" "$SUITE/labels.jsonl" "$DATA/toy/"
  export IGOR_EVAL_DATA_DIR="$DATA"
  eval_run "$SUITE" dev fake:a
  [ "$(run_field score 1)" = 0.75 ]
}

@test "eval_data_dir falls back to the suite dir" {
  unset IGOR_EVAL_DATA_DIR
  [ "$(eval_data_dir "$SUITE")" = "$SUITE" ]
}
