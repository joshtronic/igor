#!/usr/bin/env bats
# The contract every model adapter must pass. Run per adapter:
#   ADAPTER=anthropic bats tests/contract/model.bats
# Adapter-specific stubbing lives in tests/contract/stub-$ADAPTER.bash and
# defines contract_stub_ok, contract_stub_fail, contract_spawns_child, and
# (when it spawns a child) contract_child_env.
load ../helpers

setup() {
  setup_igor
  ADAPTER="${ADAPTER:-fake}"
  FN="${ADAPTER//-/_}"
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/labels.sh"
  source "$IGOR_ROOT/lib/adapters/model/$ADAPTER.sh"
  source "$IGOR_ROOT/tests/contract/stub-$ADAPTER.bash"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  contract_stub_ok
}

has_cap() { [[ " $("${FN}_capabilities") " == *" $1 "* ]]; }

@test "capabilities include call or judge" {
  has_cap call || has_cap judge
}

@test "version prints non-empty" {
  run "${FN}_version"
  [ "$status" -eq 0 ]
  [ -n "$output" ]
}

@test "call writes result.txt and meta.json with required keys" {
  has_cap call || skip "no call capability"
  "${FN}_call" "$MODEL_UNDER_TEST" - "$C/system.txt" "$C/user.txt" "$OUT"
  [ -s "$OUT/result.txt" ]
  jq -e 'has("ok") and has("kind") and has("cost_usd") and has("input_tokens")
         and has("output_tokens") and has("latency_ms") and has("detail")
         and (.kind | IN("ok","limit","auth","refusal","other"))' "$OUT/meta.json"
}

@test "judge returns one of the criteria keys" {
  has_cap judge || skip "no judge capability"
  "${FN}_judge" "$MODEL_UNDER_TEST" - "$C/question.json" "$C/state.json" "$OUT"
  grep -qxE 'low|high' "$OUT/result.txt"
  jq -e '.ok == true and .kind == "ok" and (.model_resolved | type) == "string"' "$OUT/meta.json"
}

@test "failure sets ok=false, a kind, and returns 1" {
  contract_stub_fail
  if has_cap judge; then
    run "${FN}_judge" "$MODEL_UNDER_TEST" - "$C/question.json" "$C/state.json" "$OUT"
  else
    run "${FN}_call" "$MODEL_UNDER_TEST" - "$C/system.txt" "$C/user.txt" "$OUT"
  fi
  [ "$status" -eq 1 ]
  jq -e '.ok == false and (.kind | IN("limit","auth","refusal","other"))' "$OUT/meta.json"
}

@test "effort is ignored when unsupported" {
  has_cap call || skip "no call capability"
  has_cap effort && skip "adapter supports effort"
  "${FN}_call" "$MODEL_UNDER_TEST" high "$C/system.txt" "$C/user.txt" "$OUT"
  jq -e '.ok == true' "$OUT/meta.json"
}

@test "no ANTHROPIC_API_KEY reaches the child" {
  contract_spawns_child || skip "adapter spawns no child process"
  export ANTHROPIC_API_KEY=sk-should-not-leak
  "${FN}_call" "$MODEL_UNDER_TEST" - "$C/system.txt" "$C/user.txt" "$OUT" || true
  ! contract_child_env | grep -q "^ENV:ANTHROPIC_API_KEY=" || false
}
