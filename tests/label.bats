#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core label; do source "$IGOR_ROOT/lib/$f.sh"; done
  SUITE="$BATS_TEST_TMPDIR/s"; mkdir -p "$SUITE"
  for id in a b c; do
    jq -nc --arg id "$id" '{id:$id, state:{subject:("change " + $id), diffstat:"+1 -0 in 1 files", files:["x"]}}'
  done > "$SUITE/cases.jsonl"
}

lab() { label_run "$SUITE" s low medium high 2>/dev/null; }
answers() { jq -r '"\(.id)=\(.answer)"' "$SUITE/labels.jsonl" | paste -sd' ' -; }

@test "labels append with labeler and split" {
  printf '1\n3\n' | lab
  [ "$(answers)" = "a=low b=high" ]
  jq -e 'select(.id=="a") | .labeler=="s" and (.split|IN("dev","test"))' "$SUITE/labels.jsonl"
}

@test "already-labeled cases are skipped" {
  printf '1\n3\n' | lab
  printf '2\n' | lab
  [ "$(answers)" = "a=low b=high c=medium" ]
}

@test "s skips a case and q stops, keeping prior labels" {
  printf '1\ns\nq\n2\n' | lab
  [ "$(answers)" = "a=low" ]
}

@test "split is deterministic for an id" {
  printf '1\n1\n1\n' | lab
  for id in a b c; do
    d=$(printf '%s' "$id" | sha256_hex | cut -c1)
    want=$([[ "$d" =~ [0-7] ]] && echo test || echo dev)
    [ "$(jq -r --arg i "$id" 'select(.id==$i) | .split' "$SUITE/labels.jsonl")" = "$want" ]
  done
}

@test "an invalid key is ignored, not recorded" {
  printf '9\nx\n2\n' | lab
  [ "$(answers)" = "a=medium" ]
}

@test "choices default to the question's criteria and unknown choices are refused" {
  cp "$IGOR_ROOT/tests/fixtures/contract/question.json" "$SUITE/question.json"
  [ "$(label_choices "$SUITE" "")" = "low high" ]
  run label_choices "$SUITE" "low med"
  [ "$status" -ne 0 ]
  [[ "$output" == *med* ]]
}

@test "labels carry provenance: when, how long to decide, and the rubric in force" {
  export IGOR_LABEL_RUBRIC=abc123
  printf '1\n' | lab
  jq -e 'select(.id=="a") | (.labeled_at | test("^20[0-9]{2}-")) and (.decide_ms | type) == "number" and .rubric == "abc123"' "$SUITE/labels.jsonl"
}

@test "recheck relabels N past cases blind into a separate file, originals untouched" {
  printf '1\n3\n1\n' | lab
  before=$(cat "$SUITE/labels.jsonl")
  export IGOR_RECHECK_SEED=7
  run bash -c "source '$IGOR_ROOT/lib/core.sh'; source '$IGOR_ROOT/lib/label.sh'; printf '1\n1\n' | label_recheck '$SUITE' s 2 low medium high"
  [ "$status" -eq 0 ]
  [ "$(cat "$SUITE/labels.jsonl")" = "$before" ]
  [ "$(wc -l < "$SUITE/labels.recheck.jsonl")" -eq 2 ]
  jq -e '.labeler=="s" and (.labeled_at|length) > 0 and has("answer")' "$SUITE/labels.recheck.jsonl"
  [[ "$output" != *"low)"* ]]  # the earlier answer is never shown
}

@test "agreement reports percent, Cohen's kappa, flips, and days since the last recheck" {
  printf '%s\n' '{"id":"a","split":"dev","labeler":"s","answer":"low"}' '{"id":"b","split":"dev","labeler":"s","answer":"low"}' \
    '{"id":"c","split":"dev","labeler":"s","answer":"high"}' '{"id":"d","split":"dev","labeler":"s","answer":"high"}' > "$SUITE/labels.jsonl"
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  for x in a:low b:high c:high d:high; do
    jq -nc --arg id "${x%%:*}" --arg a "${x##*:}" --arg t "$now" '{id:$id, labeler:"s", answer:$a, labeled_at:$t}'
  done > "$SUITE/labels.recheck.jsonl"
  run label_agreement "$SUITE"
  [ "$status" -eq 0 ]
  [[ "$output" == *"75%"* ]]
  [[ "$output" == *"kappa 0.50"* ]]
  [[ "$output" == *"b: low -> high"* ]]
  [[ "$output" == *"0 days since the last recheck"* ]]
}

@test "recheck can be limited to one split" {
  printf '1\n3\n1\n' | lab
  want=$(jq -r 'select(.split=="test") | .id' "$SUITE/labels.jsonl" | sort | paste -sd' ' -)
  export IGOR_RECHECK_SEED=3 IGOR_RECHECK_SPLIT=test
  bash -c "source '$IGOR_ROOT/lib/core.sh'; source '$IGOR_ROOT/lib/label.sh'; printf '1\n1\n1\n' | label_recheck '$SUITE' s 10 low medium high" 2>/dev/null
  [ "$(jq -r .id "$SUITE/labels.recheck.jsonl" | sort | paste -sd' ' -)" = "$want" ]
}
