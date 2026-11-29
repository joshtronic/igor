#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db ledger; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
}

@test "ledger_start returns an id and opens a row" {
  id=$(ledger_start fake m - judge:x ref1 60)
  [ "$id" -eq 1 ]
  [ "$(db_query "SELECT finished_at FROM ledger WHERE id=$id" | jq -r '.[0].finished_at')" = null ]
}

@test "ledger_finish records the meta" {
  id=$(ledger_start fake m - judge:x ref1 60)
  mkdir -p "$BATS_TEST_TMPDIR/o"
  model_meta_write "$BATS_TEST_TMPDIR/o" true ok 0.01 5 6 70 fine
  ledger_finish "$id" "$BATS_TEST_TMPDIR/o/meta.json"
  db_query "SELECT * FROM ledger WHERE id=$id" | jq -e '.[0] | .ok==1 and .kind=="ok" and ((.cost_usd - 0.01) | fabs) < 1e-9 and .input_tokens==5 and .output_tokens==6 and .latency_ms==70 and .finished_at != null'
}

@test "killed call leaves an open row that ledger_check reports" {
  db_exec "INSERT INTO ledger(started_at,adapter,model,role,timeout_s) VALUES (strftime('%Y-%m-%dT%H:%M:%SZ','now','-10 minutes'),'fake','m','judge:x',60)"
  run ledger_check
  [ "$status" -eq 1 ]
  [[ "$output" == *"OPEN 1 judge:x fake/m"* ]]
}

@test "fresh open row within its timeout is not reported" {
  ledger_start fake m - judge:x ref1 600 >/dev/null
  run ledger_check
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "ledger keeps the resolved model" {
  id=$(ledger_start fake m - judge:x ref1 60)
  mkdir -p "$BATS_TEST_TMPDIR/o"
  model_meta_write "$BATS_TEST_TMPDIR/o" true ok 0 1 1 1 fine
  jq '.model_resolved = "m-2026-11"' "$BATS_TEST_TMPDIR/o/meta.json" > "$BATS_TEST_TMPDIR/o/m" && mv "$BATS_TEST_TMPDIR/o/m" "$BATS_TEST_TMPDIR/o/meta.json"
  ledger_finish "$id" "$BATS_TEST_TMPDIR/o/meta.json"
  [ "$(db_query "SELECT model_resolved FROM ledger WHERE id=$id" | jq -r '.[0].model_resolved')" = m-2026-11 ]
}

@test "a failed call keeps the provider's error detail in the ledger" {
  id=$(ledger_start fake m - judge:x ref1 60)
  mkdir -p "$BATS_TEST_TMPDIR/o"
  model_meta_write "$BATS_TEST_TMPDIR/o" false limit null null null 5 "openrouter HTTP 429: Rate limit exceeded: free-models-per-day"
  ledger_finish "$id" "$BATS_TEST_TMPDIR/o/meta.json"
  [[ "$(db_query "SELECT detail FROM ledger WHERE id=$id" | jq -r '.[0].detail')" == *"free-models-per-day"* ]]
}
