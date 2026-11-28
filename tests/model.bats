#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db ledger labels model; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"
}

rows() { db_query "SELECT * FROM ledger" | jq "$1"; }

@test "every call writes a finished ledger row" {
  model_call eval:t ref1 fake m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$(rows length)" -eq 1 ]
  rows '.[0]' | jq -e '.ok==1 and .finished_at != null and .role=="eval:t" and .adapter=="fake"'
}

@test "failed call still finishes its row" {
  export FAKE_FAIL=limit
  run model_judge judge:x ref1 fake m - "$C/question.json" "$C/state.json" "$OUT"
  [ "$status" -eq 1 ]
  rows '.[0]' | jq -e '.ok==0 and .kind=="limit" and .finished_at != null'
}

@test "empty model dies before touching the ledger" {
  run model_call eval:t ref1 fake "" - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -ne 0 ]
  [[ "$output" == *"model not set"* ]]
  [ "$(rows length)" -eq 0 ]
}

@test "call on a judge-only adapter exits 2" {
  export IGOR_JEV_KEY_FILE=/nonexistent
  run model_call eval:t ref1 jev jev-1 - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -eq 2 ]
  [ "$(rows length)" -eq 0 ]
}

@test "unknown adapter dies" {
  run model_call eval:t ref1 nosuch m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -ne 0 ]
  [[ "$output" == *nosuch* ]]
}

@test "adapter that writes no meta is recorded as a failure" {
  export FAKE_NO_META=1
  run model_call eval:t ref1 fake m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -eq 1 ]
  rows '.[0]' | jq -e '.ok==0 and .kind=="other" and .finished_at != null'
}

@test "model_judge records the effort it was given" {
  model_judge judge:x ref1 fake m low "$C/question.json" "$C/state.json" "$OUT"
  rows '.[0]' | jq -e '.effort=="low"'
}
