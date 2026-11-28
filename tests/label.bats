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
