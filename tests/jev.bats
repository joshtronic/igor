#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/model/jev.sh"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/jev"
  export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  printf 'key-abc\n' > "$BATS_TEST_TMPDIR/jev-key"
  export IGOR_JEV_KEY_FILE="$BATS_TEST_TMPDIR/jev-key"
}

judge() { jev_judge jev-1.13.0 - "$C/question.json" "$C/state.json" "$OUT"; }
calls() { grep -c '^ARGV:' "$FAKE_CURL_LOG"; }

@test "ok maps choice, confidence, probabilities" {
  export FAKE_CURL_SEQ=200:ok.json
  judge
  [ "$(cat "$OUT/result.txt")" = low ]
  jq -e '.ok and .confidence==0.83 and .probabilities.high==0.17 and .cost_estimated==true' "$OUT/meta.json"
}

@test "request body carries model, state and the question" {
  export FAKE_CURL_SEQ=200:ok.json
  judge
  grep -q -- '/v1/systemone' "$FAKE_CURL_LOG"
  jq -e '.model=="jev-1.13.0" and .state.subject=="docs: fix typo"
         and .questions.q.type=="choice" and (.questions.q.criteria|has("low"))' "$FAKE_CURL_LOG.req"
}

@test "429 then 200 retries once and succeeds" {
  export FAKE_CURL_SEQ=429:429.txt,200:ok.json
  judge
  [ "$(calls)" -eq 2 ]
  jq -e '.ok' "$OUT/meta.json"
}

@test "four 429s give up with kind=other" {
  export FAKE_CURL_SEQ=429:429.txt,429:429.txt,429:429.txt,429:429.txt,200:ok.json
  run judge
  [ "$status" -eq 1 ]
  [ "$(calls)" -eq 4 ]
  jq -e '.ok==false and .kind=="other"' "$OUT/meta.json"
}

@test "401 is kind=auth" {
  export FAKE_CURL_SEQ=401:401.txt
  run judge
  [ "$status" -eq 1 ]
  jq -e '.kind=="auth"' "$OUT/meta.json"
}

@test "missing key file is kind=auth and makes no request" {
  export FAKE_CURL_SEQ=200:ok.json IGOR_JEV_KEY_FILE="$BATS_TEST_TMPDIR/nope"
  run judge
  [ "$status" -eq 1 ]
  jq -e '.kind=="auth"' "$OUT/meta.json"
  [ ! -e "$FAKE_CURL_LOG" ]
}

@test "key never appears in curl argv" {
  export FAKE_CURL_SEQ=200:ok.json
  judge
  ! grep -q key-abc "$FAKE_CURL_LOG" || false
  grep -q key-abc "$FAKE_CURL_LOG.stdin"
}

@test "a huge Retry-After is capped" {
  export FAKE_CURL_SEQ=429:429.txt,200:ok.json FAKE_RETRY_AFTER=3600 IGOR_JEV_RETRY_CAP_S=0
  run timeout 20 bash -c "source '$IGOR_ROOT/lib/core.sh'; source '$IGOR_ROOT/lib/adapters/model/jev.sh'; jev_judge jev-1.13.0 - '$C/question.json' '$C/state.json' '$OUT'"
  [ "$status" -eq 0 ]
}

@test "a non-numeric confidence from the API is coerced to null" {
  printf '%s\n' '{"answers":{"q":{"choice":"low","confidence":"NULL); DROP TABLE x; --","probabilities":"nope"}}}' > "$BATS_TEST_TMPDIR/evil.json"
  export FAKE_CURL_DIR="$BATS_TEST_TMPDIR" FAKE_CURL_SEQ=200:evil.json
  judge
  jq -e '.confidence == null and .probabilities == null' "$OUT/meta.json"
}

@test "records the model that actually answered" {
  export FAKE_CURL_SEQ=200:ok.json
  judge
  jq -e '.model_resolved == "jev-1.13.0"' "$OUT/meta.json"
}

@test "cost is estimated from request size at Jev's published price" {
  export FAKE_CURL_SEQ=200:ok.json
  judge
  jq -e '.cost_usd > 0 and .cost_usd < 0.0001 and .cost_estimated == true and .input_tokens > 0' "$OUT/meta.json"
}
