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
}

call() { anthropic_call haiku "${1:--}" "$C/system.txt" "$C/user.txt" "$OUT"; }

@test "ok envelope maps result, cost and tokens" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  call
  [ "$(cat "$OUT/result.txt")" = hello ]
  jq -e '.ok and .kind=="ok" and .cost_usd==0.0123 and .input_tokens==812 and .output_tokens==40' "$OUT/meta.json"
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
  ! grep -q -- '--bare' "$FAKE_CLAUDE_LOG"
  grep -qx "ENV:CLAUDE_CONFIG_DIR=$IGOR_STATE_DIR/claude-config" "$FAKE_CLAUDE_LOG"
  grep -qx "ENV:CLAUDE_CODE_OAUTH_TOKEN=tok-123" "$FAKE_CLAUDE_LOG"
  grep -qx "ENV:DISABLE_AUTOUPDATER=1" "$FAKE_CLAUDE_LOG"
  ! grep -q '^ENV:ANTHROPIC_API_KEY=' "$FAKE_CLAUDE_LOG"
}

@test "effort flag only when given" {
  export FAKE_CLAUDE_OUT="$X/ok.json"
  call -
  ! grep -q -- '--effort' "$FAKE_CLAUDE_LOG"
  call high
  grep -q -- '--effort high' "$FAKE_CLAUDE_LOG"
}

@test "judge parses CHOICE and CONFIDENCE" {
  export FAKE_CLAUDE_OUT="$X/judge_ok.json"
  anthropic_judge haiku "$C/question.json" "$C/state.json" "$OUT"
  [ "$(cat "$OUT/result.txt")" = low ]
  jq -e '.ok and .confidence==0.8' "$OUT/meta.json"
}

@test "judge rejects a choice outside the criteria" {
  export FAKE_CLAUDE_OUT="$X/judge_bad.json"
  run anthropic_judge haiku "$C/question.json" "$C/state.json" "$OUT"
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="other"' "$OUT/meta.json"
}
