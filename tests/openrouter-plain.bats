#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/labels.sh"
  source "$IGOR_ROOT/lib/adapters/model/openrouter-plain.sh"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/openrouter" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  printf 'sk-or-test\n' > "$BATS_TEST_TMPDIR/or-key"
  export IGOR_OPENROUTER_KEY_FILE="$BATS_TEST_TMPDIR/or-key"
}

judge() { openrouter_plain_judge amazon/nova-micro-v1 - "$C/question.json" "$C/state.json" "$OUT"; }

@test "plain judge parses CHOICE and CONFIDENCE lines" {
  export FAKE_CURL_SEQ=200:plain_ok.json
  judge
  [ "$(cat "$OUT/result.txt")" = low ]
  jq -e '.ok and .confidence==0.7 and .cost_usd==0.00003 and .model_resolved=="amazon/nova-micro-v1"' "$OUT/meta.json"
}

@test "plain judge sends no response_format and doesn't require parameters" {
  export FAKE_CURL_SEQ=200:plain_ok.json
  judge
  jq -e '(has("response_format") | not) and (.provider.require_parameters | not) and .provider.data_collection=="deny"' "$FAKE_CURL_LOG.req"
}

@test "a chatty reply is rejected, keeping its cost" {
  export FAKE_CURL_SEQ=200:plain_chatty.json
  run judge
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="other" and .cost_usd==0.00003' "$OUT/meta.json"
}
