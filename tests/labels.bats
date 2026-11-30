#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/labels.sh"
  F="$IGOR_ROOT/tests/fixtures/labels"
}

@test "labels and body parse" {
  run labels_parse "$F/good.txt" VERDICT REASON
  [ "$status" -eq 0 ]
  [ "$(jq -r .VERDICT <<<"$output")" = low ]
  [ "$(jq -r .REASON <<<"$output")" = "docs only" ]
  [ "$(jq -r .body <<<"$output")" = "$(printf 'line one\nline two')" ]
}

@test "no sentinel means empty body; leading blank lines allowed" {
  run labels_parse "$F/good-nobody.txt" VERDICT
  [ "$status" -eq 0 ]
  [ "$(jq -r .body <<<"$output")" = "" ]
}

@test "truncated head is rejected as preamble" {
  run labels_parse "$F/truncated-head.txt" REASON
  [ "$status" -eq 1 ]
  [[ "$output" == *preamble* ]]
}

@test "duplicate label is rejected" {
  run labels_parse "$F/dup-label.txt" VERDICT
  [ "$status" -eq 1 ]
  [[ "$output" == *duplicate* ]]
}

@test "chatty preamble is rejected" {
  run labels_parse "$F/preamble.txt" VERDICT
  [ "$status" -eq 1 ]
}

@test "missing required label names it" {
  run labels_parse "$F/missing.txt" VERDICT
  [ "$status" -eq 1 ]
  [[ "$output" == *VERDICT* ]]
}

@test "labels_choice rejects a value outside the allowed set" {
  run labels_choice "$F/badchoice.txt" VERDICT low medium high
  [ "$status" -eq 1 ]
}

@test "labels_choice echoes an allowed value" {
  run labels_choice "$F/good.txt" VERDICT low medium high
  [ "$status" -eq 0 ]
  [ "$output" = low ]
}

@test "a body larger than the OS argument limit parses (never passed to jq on argv)" {
  { printf 'STATUS: done\nSUMMARY: big\n===BODY===\nfirst\n'; head -c 2100000 /dev/zero | tr '\0' x; printf '\nlast\n'; } > "$BATS_TEST_TMPDIR/big.txt"
  run labels_parse "$BATS_TEST_TMPDIR/big.txt" STATUS SUMMARY
  [ "$status" -eq 0 ]
  [ "$(jq -r .STATUS <<<"$output")" = done ]
  [ "$(jq -r '.body | length' <<<"$output")" -eq $((2100000 + 11)) ]
  [ "$(jq -r '.body | split("\n") | first' <<<"$output")" = first ]
  [ "$(jq -r '.body | split("\n") | last' <<<"$output")" = last ]
}
