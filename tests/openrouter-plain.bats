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


@test "a chatty reply is rejected, keeping its cost" {
  export FAKE_CURL_SEQ=200:plain_chatty.json
  run judge
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="other" and .cost_usd==0.00003' "$OUT/meta.json"
}

@test "review: plain keeps require_parameters and a reasoning-sized token budget" {
  export FAKE_CURL_SEQ=200:plain_ok.json
  judge
  jq -e '.provider.require_parameters==true and .max_completion_tokens==4096' "$FAKE_CURL_LOG.req"
}

@test "review: plain accepts a CRLF reply" {
  jq -c '.choices[0].message.content="CHOICE: low\r\nCONFIDENCE: 0.6\r\n"' "$FAKE_CURL_DIR/plain_ok.json" > "$BATS_TEST_TMPDIR/crlf.json"
  export FAKE_CURL_DIR="$BATS_TEST_TMPDIR" FAKE_CURL_SEQ=200:crlf.json
  judge
  [ "$(cat "$OUT/result.txt")" = low ]
}

@test "plain honors a pinned host too" {
  export FAKE_CURL_SEQ=200:plain_ok.json
  openrouter_plain_judge amazon/nova-micro-v1@amazon-bedrock - "$C/question.json" "$C/state.json" "$OUT"
  jq -e '.model=="amazon/nova-micro-v1" and .provider.only==["amazon-bedrock"] and .provider.allow_fallbacks==false' "$FAKE_CURL_LOG.req"
}
