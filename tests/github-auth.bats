#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/forge/github.sh"
  mkdir -p "$IGOR_STATE_DIR"
  openssl genrsa -out "$BATS_TEST_TMPDIR/key.pem" 2048 2>/dev/null
  openssl rsa -in "$BATS_TEST_TMPDIR/key.pem" -pubout -out "$BATS_TEST_TMPDIR/pub.pem" 2>/dev/null
  export IGOR_GITHUB_APP_ID=123 IGOR_GITHUB_APP_KEY_FILE="$BATS_TEST_TMPDIR/key.pem" IGOR_GITHUB_OWNERS="octo other"
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/github" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  export FAKE_CURL_SEQ=200:installation.json,201:token.json
}

b64url_decode() {
  local s="$1"
  s="${s//-/+}"; s="${s//_//}"
  while [ $(( ${#s} % 4 )) -ne 0 ]; do s="$s="; done
  printf '%s' "$s" | openssl base64 -d -A
}

@test "jwt verifies with the public key and carries iss/iat/exp" {
  jwt=$(github_jwt)
  IFS=. read -r h p s <<<"$jwt"
  b64url_decode "$s" > "$BATS_TEST_TMPDIR/sig.bin"
  printf '%s.%s' "$h" "$p" > "$BATS_TEST_TMPDIR/signed"
  openssl dgst -sha256 -verify "$BATS_TEST_TMPDIR/pub.pem" -signature "$BATS_TEST_TMPDIR/sig.bin" "$BATS_TEST_TMPDIR/signed"
  b64url_decode "$h" | jq -e '.alg=="RS256" and .typ=="JWT"'
  b64url_decode "$p" | jq -e '.iss=="123" and (.exp - .iat == 600)'
}

@test "token is cached until near expiry" {
  export FAKE_CURL_SEQ=200:installation.json,201:token.json,200:installation.json
  [ "$(github_token octo/repo)" = ghs_faketoken ]
  [ "$(github_token octo/repo)" = ghs_faketoken ]
  [ "$(grep -c -- '-X POST' "$FAKE_CURL_LOG")" -eq 1 ]
  [ "$(stat -c %a "$IGOR_STATE_DIR/github-token-42" 2>/dev/null || stat -f %Lp "$IGOR_STATE_DIR/github-token-42")" = 600 ]
}

@test "an installation on an account outside IGOR_GITHUB_OWNERS is refused" {
  export FAKE_CURL_SEQ=200:installation_stranger.json,201:token.json
  run github_token stranger/repo
  [ "$status" -ne 0 ]
  [[ "$output" == *stranger* ]]
  ! grep -q -- '-X POST' "$FAKE_CURL_LOG"
}

@test "an expiring token is refreshed" {
  exp=$(jq -nr 'now + 120 | todate')
  jq -n --arg e "$exp" '{token:"ghs_old", expires_at:$e}' > "$IGOR_STATE_DIR/github-token-42"
  [ "$(github_token octo/repo)" = ghs_faketoken ]
  [ "$(grep -c -- '-X POST' "$FAKE_CURL_LOG")" -eq 1 ]
}

@test "a fresh cached token is reused without a POST" {
  exp=$(jq -nr 'now + 1800 | todate')
  jq -n --arg e "$exp" '{token:"ghs_cached", expires_at:$e}' > "$IGOR_STATE_DIR/github-token-42"
  [ "$(github_token octo/repo)" = ghs_cached ]
  ! grep -q -- '-X POST' "$FAKE_CURL_LOG"
}

@test "tokens and the key never appear on argv" {
  export FAKE_CURL_SEQ=200:installation.json,201:token.json,200:installation.json,200:installation.json
  github_token octo/repo >/dev/null
  github_api GET /repos/octo/repo >/dev/null
  ! grep -q 'ghs_\|BEGIN\|eyJ' "$FAKE_CURL_LOG"
  grep -q 'ghs_faketoken' "$FAKE_CURL_LOG.stdin"
}

@test "a missing key file fails closed naming the variable" {
  export IGOR_GITHUB_APP_KEY_FILE="$BATS_TEST_TMPDIR/nope.pem"
  run github_jwt
  [ "$status" -ne 0 ]
  [[ "$output" == *IGOR_GITHUB_APP_KEY_FILE* ]]
}

@test "a missing app id fails closed naming the variable" {
  unset IGOR_GITHUB_APP_ID
  run github_jwt
  [ "$status" -ne 0 ]
  [[ "$output" == *IGOR_GITHUB_APP_ID* ]]
}

@test "github_api sets GITHUB_STATUS, sends the API version, and fails on non-2xx" {
  export FAKE_CURL_SEQ=200:installation.json,201:token.json,200:installation.json,404:404.json
  github_api GET /repos/octo/repo/issues >"$BATS_TEST_TMPDIR/o"
  [ "$GITHUB_STATUS" = 200 ]
  grep -q 'X-GitHub-Api-Version: 2022-11-28' "$FAKE_CURL_LOG"
  grep -q 'api.github.com/repos/octo/repo/issues' "$FAKE_CURL_LOG"
  run github_api GET /repos/octo/repo/nope
  [ "$status" -eq 1 ]
}

@test "app-level paths use the JWT as bearer and skip installation lookup" {
  export FAKE_CURL_SEQ=200:installation.json
  github_api GET /app >/dev/null
  [ "$(grep -c . "$FAKE_CURL_LOG")" -eq 1 ]
  grep -q 'api.github.com/app$' "$FAKE_CURL_LOG"
  tok=$(grep -o 'Bearer [^"]*' "$FAKE_CURL_LOG.stdin" | head -1 | cut -d' ' -f2)
  [ "$(awk -F. '{print NF}' <<<"$tok")" -eq 3 ]
  b64url_decode "$(cut -d. -f2 <<<"$tok")" | jq -e '.iss=="123"'
}

@test "a POST that gets a 502 is attempted exactly once" {
  export IGOR_GITHUB_RETRY_WAIT_S=0 FAKE_CURL_SEQ=200:installation.json,201:token.json,502:404.json
  printf '{}' > "$BATS_TEST_TMPDIR/b.json"
  run github_api POST /repos/octo/repo/issues "$BATS_TEST_TMPDIR/b.json"
  [ "$status" -eq 1 ]
  [ "$(grep -c 'POST.*repos/octo/repo/issues' "$FAKE_CURL_LOG")" -eq 1 ]
}

@test "a GET that gets a 502 then 200 succeeds" {
  export IGOR_GITHUB_RETRY_WAIT_S=0 FAKE_CURL_SEQ=200:installation.json,201:token.json,502:404.json,200:installation.json
  run github_api GET /repos/octo/repo/issues
  [ "$status" -eq 0 ]
}

@test "github_api_to leaves GITHUB_STATUS set in the caller and returns 1 on 404" {
  export FAKE_CURL_SEQ=200:installation.json,201:token.json,404:404.json
  f="$BATS_TEST_TMPDIR/out"
  run_in_shell() { github_api_to "$f" GET /repos/octo/repo/x; }
  rc=0; run_in_shell || rc=$?
  [ "$rc" -eq 1 ]
  [ "$GITHUB_STATUS" = 404 ]
  grep -q 'Not Found' "$f"
}

@test "a non-repo path without GITHUB_REPO fails naming GITHUB_REPO" {
  unset GITHUB_REPO
  run github_api GET /installation/repositories
  [ "$status" -ne 0 ]
  [[ "$output" == *GITHUB_REPO* ]]
  GITHUB_REPO=bad run github_api GET /installation/repositories
  [ "$status" -ne 0 ]
  [[ "$output" == *GITHUB_REPO* ]]
}

@test "a non-repo path uses GITHUB_REPO for the token" {
  export FAKE_CURL_SEQ=200:installation.json,201:token.json,200:installation.json
  GITHUB_REPO=octo/repo run github_api GET /installation/repositories
  [ "$status" -eq 0 ]
  grep -q 'repos/octo/repo/installation' "$FAKE_CURL_LOG"
}
