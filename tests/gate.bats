#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db ledger labels model eval gate; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
  SUITE="$BATS_TEST_TMPDIR/toy"
  cp -R "$IGOR_ROOT/tests/fixtures/evals/toy" "$SUITE"
  # make a test split: c1..c3 low + c4 high, same as dev
  sed 's/"dev"/"test"/' "$SUITE/labels.jsonl" > "$SUITE/l.tmp" && mv "$SUITE/l.tmp" "$SUITE/labels.jsonl"
  export IGOR_EVAL_DATA_DIR="$BATS_TEST_TMPDIR"
  export FAKE_CHOICE=low
}

@test "unproven prompt is refused" {
  run gate_require "$SUITE"
  [ "$status" -eq 3 ]
  [[ "$output" == *unproven* ]]
}

@test "signoff without a passing test run is refused" {
  run bash -c "source '$IGOR_ROOT/lib/core.sh'; for f in db ledger labels model eval gate; do source '$IGOR_ROOT/lib/'\$f.sh; done; export IGOR_EVAL_DATA_DIR='$BATS_TEST_TMPDIR'; gate_signoff '$SUITE' <<< y"
  [ "$status" -eq 1 ]
  [[ "$output" == *"no passing test-split run"* ]]
}

@test "signoff after a passing run makes it apprentice" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  [ "$(gate_status "$SUITE")" = apprentice ]
  run gate_require "$SUITE"
  [ "$status" -eq 0 ]
}

@test "answering no leaves it unproven" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< n || true
  [ "$(gate_status "$SUITE")" = unproven ]
}

@test "signing off twice changes nothing" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  t1=$(db_query "SELECT signed_off_at FROM prompt_versions" | jq -r '.[0].signed_off_at')
  gate_signoff "$SUITE" <<< y
  [ "$(db_query 'SELECT count(*) AS n FROM prompt_versions' | jq '.[0].n')" -eq 1 ]
  [ "$(db_query "SELECT signed_off_at FROM prompt_versions" | jq -r '.[0].signed_off_at')" = "$t1" ]
}

@test "one-byte edit after signoff is refused again" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  printf ' ' >> "$SUITE/prompt.md"
  run gate_require "$SUITE"
  [ "$status" -eq 3 ]
  [ "$(gate_status "$SUITE")" = unproven ]
}

@test "graded tasks promote to trusted at threshold" {
  export IGOR_TRUST_AFTER=2
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  gate_record_graded "$SUITE"
  [ "$(gate_status "$SUITE")" = apprentice ]
  gate_record_graded "$SUITE"
  [ "$(gate_status "$SUITE")" = trusted ]
}

@test "sign-off binds the config that passed" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  gate_require "$SUITE" fake:a-1:-
  run gate_require "$SUITE" fake:b-1:-
  [ "$status" -eq 3 ]
}

@test "graded task on an unsigned prompt is an error" {
  run gate_record_graded "$SUITE"
  [ "$status" -ne 0 ]
}

@test "the same prompt in two suites is tracked separately" {
  eval_run "$SUITE" test fake:a-1
  gate_signoff "$SUITE" <<< y
  cp -R "$SUITE" "$BATS_TEST_TMPDIR/toy2"
  [ "$(gate_status "$BATS_TEST_TMPDIR/toy2")" = unproven ]
}
