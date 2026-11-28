#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/labels.sh"
  source "$IGOR_ROOT/lib/adapters/model/anthropic.sh"
  X="$IGOR_ROOT/tests/fixtures/claude"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  export IGOR_CLAUDE_VERSION=2.1.326
  export FAKE_CLAUDE_LOG="$BATS_TEST_TMPDIR/claude.log"
  export IGOR_CHILD_ENV_PASS="FAKE_CLAUDE_OUT FAKE_CLAUDE_RC FAKE_CLAUDE_LOG FAKE_CLAUDE_VERSION FAKE_CLAUDE_STDERR"
}

call() { anthropic_call haiku "${1:--}" "$C/system.txt" "$C/user.txt" "$OUT"; }

@test "ok envelope maps result, cost and tokens (cached input counts)" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  call
  [ "$(cat "$OUT/result.txt")" = hello ]
  jq -e '.ok and .kind=="ok" and .cost_usd==0.0123 and .input_tokens==2012 and .output_tokens==40' "$OUT/meta.json"
}

@test "usage-limit envelope fails with kind=limit" {
  export FAKE_CLAUDE_OUT="$X/limit.json" FAKE_CLAUDE_RC=1
  run call
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="limit"' "$OUT/meta.json"
}

@test "auth failure classified as auth" {
  export FAKE_CLAUDE_OUT="$X/auth.json" FAKE_CLAUDE_RC=1
  run call
  [ "$status" -eq 1 ]
  jq -e '.kind=="auth"' "$OUT/meta.json"
}

@test "non-JSON stdout is kind=other, not a crash" {
  export FAKE_CLAUDE_OUT="$X/garbage.txt"
  run call
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="other"' "$OUT/meta.json"
}

@test "pinned version mismatch refuses to run" {
  export FAKE_CLAUDE_OUT="$X/ok.json" FAKE_CLAUDE_VERSION=9.9.9
  run call
  [ "$status" -eq 1 ]
  jq -e '.kind=="other" and (.detail|test("9.9.9"))' "$OUT/meta.json"
  [ ! -s "$FAKE_CLAUDE_LOG" ]
}

@test "isolated config dir, token, no autoupdate, required flags, never --bare" {
  export FAKE_CLAUDE_OUT="$X/ok.json" ANTHROPIC_API_KEY=sk-leak
  printf 'tok-123\n' > "$BATS_TEST_TMPDIR/tok"
  export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  call
  grep -q -- '--strict-mcp-config' "$FAKE_CLAUDE_LOG"
  grep -q -- '--tools' "$FAKE_CLAUDE_LOG"
  grep -q -- '--no-session-persistence' "$FAKE_CLAUDE_LOG"
  ! grep '^ARGV:' "$FAKE_CLAUDE_LOG" | grep -q -- '--bare' || false
  grep -qx "ENV:CLAUDE_CONFIG_DIR=$IGOR_STATE_DIR/claude-config" "$FAKE_CLAUDE_LOG"
  grep -qx "ENV:CLAUDE_CODE_OAUTH_TOKEN=tok-123" "$FAKE_CLAUDE_LOG"
  grep -qx "ENV:DISABLE_AUTOUPDATER=1" "$FAKE_CLAUDE_LOG"
  ! grep -q '^ENV:ANTHROPIC_API_KEY=' "$FAKE_CLAUDE_LOG" || false
}

@test "effort flag only when given" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  call -
  ! grep '^ARGV:' "$FAKE_CLAUDE_LOG" | grep -q -- '--effort' || false
  call high
  grep -q -- '--effort high' "$FAKE_CLAUDE_LOG"
}

@test "judge parses CHOICE and CONFIDENCE" {
  export FAKE_CLAUDE_OUT="$X/judge_ok.json"
  anthropic_judge haiku - "$C/question.json" "$C/state.json" "$OUT"
  [ "$(cat "$OUT/result.txt")" = low ]
  jq -e '.ok and .confidence==0.8' "$OUT/meta.json"
}

@test "judge rejects a choice outside the criteria" {
  export FAKE_CLAUDE_OUT="$X/judge_bad.json"
  run anthropic_judge haiku - "$C/question.json" "$C/state.json" "$OUT"
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="other"' "$OUT/meta.json"
}

@test "the token never appears on any process's argv" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  printf 'tok-123\n' > "$BATS_TEST_TMPDIR/tok"
  export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  mkdir -p "$BATS_TEST_TMPDIR/shim"
  printf '#!/bin/bash\necho "ENVARGV: $*" >> %s/env.log\nexec /usr/bin/env "$@"\n' "$BATS_TEST_TMPDIR" > "$BATS_TEST_TMPDIR/shim/env"
  chmod +x "$BATS_TEST_TMPDIR/shim/env"
  PATH="$BATS_TEST_TMPDIR/shim:$PATH" call
  ! grep -q tok-123 "$BATS_TEST_TMPDIR/env.log" 2>/dev/null || false
  ! grep '^ARGV:' "$FAKE_CLAUDE_LOG" | grep -q tok-123 || false
  grep -qx "ENV:CLAUDE_CODE_OAUTH_TOKEN=tok-123" "$FAKE_CLAUDE_LOG"
}

@test "relative prompt paths work" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  cd "$C"
  anthropic_call haiku - system.txt user.txt "$OUT"
  jq -e '.ok' "$OUT/meta.json"
}

@test "child env is an allowlist: billing/routing and foreign secrets don't pass" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  export ANTHROPIC_BASE_URL=http://elsewhere ANTHROPIC_AUTH_TOKEN=a CLAUDE_CODE_USE_BEDROCK=1 GITHUB_TOKEN=ghp_x
  call
  ! grep -qE '^ENV:(ANTHROPIC_BASE_URL|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_USE_BEDROCK|GITHUB_TOKEN)=' "$FAKE_CLAUDE_LOG" || false
  grep -q '^ENV:PATH=' "$FAKE_CLAUDE_LOG"
  grep -q '^ENV:HOME=' "$FAKE_CLAUDE_LOG"
}

@test "plain-text auth failure is classified as auth" {
  printf 'Credit balance is too low\n' > "$BATS_TEST_TMPDIR/plain.txt"
  export FAKE_CLAUDE_OUT="$BATS_TEST_TMPDIR/plain.txt" FAKE_CLAUDE_RC=1
  run call
  [ "$status" -eq 1 ]
  jq -e '.kind=="auth"' "$OUT/meta.json"
}

@test "unparseable judge reply keeps the cost it incurred" {
  export FAKE_CLAUDE_OUT="$X/judge_bad.json"
  run anthropic_judge haiku - "$C/question.json" "$C/state.json" "$OUT"
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .cost_usd==0.002 and .input_tokens==300' "$OUT/meta.json"
}

@test "the user prompt reaches claude on stdin" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  call < /dev/null
  grep -qx 'Say hi.' "$FAKE_CLAUDE_LOG.stdin"
}

@test "judge sends the case state on stdin" {
  export FAKE_CLAUDE_OUT="$X/judge_ok.json"
  anthropic_judge haiku - "$C/question.json" "$C/state.json" "$OUT" < /dev/null
  grep -q 'docs: fix typo' "$FAKE_CLAUDE_LOG.stdin"
}

@test "a failure reported only on stderr is captured and classified" {
  : > "$BATS_TEST_TMPDIR/empty.txt"
  export FAKE_CLAUDE_OUT="$BATS_TEST_TMPDIR/empty.txt" FAKE_CLAUDE_RC=1 FAKE_CLAUDE_STDERR="Not logged in. Please run /login"
  run call
  [ "$status" -eq 1 ]
  jq -e '.kind=="auth" and (.detail|test("Not logged in"))' "$OUT/meta.json"
}

@test "judge passes effort through to claude" {
  export FAKE_CLAUDE_OUT="$X/judge_ok.json"
  anthropic_judge sonnet low "$C/question.json" "$C/state.json" "$OUT" < /dev/null
  grep -q -- '--effort low' "$FAKE_CLAUDE_LOG"
}

@test "version changes when the adapter's own code changes" {
  v1=$(anthropic_version)
  cp "$IGOR_ROOT/lib/adapters/model/anthropic.sh" "$BATS_TEST_TMPDIR/a.sh"
  echo '# tweak' >> "$BATS_TEST_TMPDIR/a.sh"
  source "$BATS_TEST_TMPDIR/a.sh"
  [ "$(anthropic_version)" != "$v1" ]
}
