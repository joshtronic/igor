#!/usr/bin/env bats
# Checkpoint-review regressions: the ledger must fail closed.
load helpers

setup() {
  setup_igor
  for f in core db ledger labels model; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"
}

@test "unmigrated db: the adapter is never invoked" {
  run model_call eval:t ref1 fake m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -ne 0 ]
  [ ! -e "$OUT/result.txt" ]
}

@test "non-integer timeout is refused before the adapter runs" {
  db_migrate 2>/dev/null
  export IGOR_CALL_TIMEOUT_S=5m
  run model_call eval:t ref1 fake m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$status" -ne 0 ]
  [ ! -e "$OUT/result.txt" ]
}

@test "ledger_finish on a missing row fails" {
  db_migrate 2>/dev/null
  mkdir -p "$OUT"
  model_meta_write "$OUT" true ok 0 1 1 1 x
  run ledger_finish 999 "$OUT/meta.json"
  [ "$status" -ne 0 ]
}

@test "non-numeric meta fields are stored as NULL, not injected" {
  db_migrate 2>/dev/null
  id=$(ledger_start fake m - r ref 60)
  mkdir -p "$OUT"
  jq -n '{ok:true,kind:"ok",cost_usd:"0, kind=1",input_tokens:"x",output_tokens:null,latency_ms:5,detail:""}' > "$OUT/meta.json"
  ledger_finish "$id" "$OUT/meta.json"
  db_query "SELECT * FROM ledger WHERE id=$id" | jq -e '.[0] | .cost_usd==null and .input_tokens==null and .kind=="ok" and .finished_at != null'
}

@test "a stale result.txt is cleared before each call" {
  db_migrate 2>/dev/null
  mkdir -p "$OUT"; echo stale > "$OUT/result.txt"
  export FAKE_NO_META=1
  run model_call eval:t ref1 fake m - "$C/system.txt" "$C/user.txt" "$OUT"
  [ ! -e "$OUT/result.txt" ]
}
