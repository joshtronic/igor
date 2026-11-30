#!/usr/bin/env bats
# Sandbox adapter contract. Fake-podman tests always run; the real-podman
# tests (isolation, egress) run only with IGOR_TEST_PODMAN=1, on the box.
load ../helpers

setup() {
  REAL_HOME="$HOME"
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/sandbox/podman.sh"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  WORK="$BATS_TEST_TMPDIR/work"; OUT="$BATS_TEST_TMPDIR/out"
  mkdir -p "$WORK" "$OUT" "$IGOR_STATE_DIR"
  export IGOR_CLAUDE_VERSION=9.9.9
  mkdir -p "$HOME/.local/share/claude/versions"
  printf 'bin' > "$HOME/.local/share/claude/versions/9.9.9"
  printf 'sk-oauth-SECRETVALUE\n' > "$BATS_TEST_TMPDIR/tok"
  export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
}

# The `run` call's argv, one element per line.
run_argv() { awk 'BEGIN{RS="--- podman\n"} /^run\n/{last=$0} END{printf "%s", last}' "$FAKE_PODMAN_LOG"; }

@test "argv carries the isolation flags" {
  sandbox_run "$WORK" 30 "$OUT" -- true
  a=$(run_argv)
  for f in --rm --cap-drop=all --security-opt=no-new-privileges --pids-limit=512 \
           --memory=4g --read-only --network=igor-agents --userns=keep-id; do
    grep -qxF -- "$f" <<<"$a" || { echo "missing $f"; echo "$a"; false; }
  done
  grep -qxF -- "$WORK:/work:Z" <<<"$a"
  grep -qxF -- "$OUT:/out:Z" <<<"$a"
  grep -qxF -- "HTTPS_PROXY=http://igor-egress:8888" <<<"$a"
  grep -qxF -- "/tmp" <<<"$a"
  grep -q -- "^/home/agent" <<<"$a"
  # only /work and /out are mounted
  [ "$(grep -c '^-v$' <<<"$a")" = 2 ]
}

@test "no token, key or HOME path on argv or in -e" {
  export ANTHROPIC_API_KEY=sk-ant-APIKEY
  sandbox_run "$WORK" 30 "$OUT" --claude -- claude -p hi
  ! grep -q 'SECRETVALUE' "$FAKE_PODMAN_LOG"
  ! grep -q 'APIKEY' "$FAKE_PODMAN_LOG"
  ! grep -q '\.pem' "$FAKE_PODMAN_LOG"
  ! grep -q "$HOME/.ssh" "$FAKE_PODMAN_LOG"
  ! grep -q 'SSH_AUTH_SOCK' "$FAKE_PODMAN_LOG"
}

@test "--claude mounts the pinned binary read-only and the token only as a secret" {
  sandbox_run "$WORK" 30 "$OUT" --claude -- claude -p hi
  a=$(run_argv)
  grep -qxF -- "$HOME/.local/share/claude/versions/9.9.9:/usr/local/bin/claude:ro" <<<"$a"
  grep -qxF -- "igor-claude-token,type=env,target=CLAUDE_CODE_OAUTH_TOKEN" <<<"$a"
  grep -qxF -- "CLAUDE_CONFIG_DIR=/home/agent/.claude" <<<"$a"
  grep -qxF -- "DISABLE_AUTOUPDATER=1" <<<"$a"
  ! grep -q 'CLAUDE_CODE_OAUTH_TOKEN=' "$FAKE_PODMAN_LOG"
}

@test "without --claude there is no secret and no claude mount" {
  sandbox_run "$WORK" 30 "$OUT" -- true
  a=$(run_argv)
  ! grep -q -- '--secret' <<<"$a"
  ! grep -q 'claude' <<<"$a"
}

@test "ANTHROPIC_API_KEY is never passed" {
  export ANTHROPIC_API_KEY=sk-ant-APIKEY
  sandbox_run "$WORK" 30 "$OUT" --claude -- claude -p hi
  ! grep -q 'ANTHROPIC_API_KEY' "$FAKE_PODMAN_LOG"
}

@test "the command runs after the image and its exit is recorded" {
  FAKE_PODMAN_EXIT=3 run sandbox_run "$WORK" 30 "$OUT" -- echo hi
  [ "$status" -eq 3 ]
  [ "$(cat "$OUT/.exit")" = 3 ]
  run_argv | tail -2 | grep -qx hi
}

@test "timeout kills the container and records exit 124" {
  export FAKE_PODMAN_SLEEP=30 IGOR_SANDBOX_KILL_AFTER_S=1
  run sandbox_run "$WORK" 1 "$OUT" -- sleep 99
  [ "$status" -eq 124 ]
  [ "$(cat "$OUT/.exit")" = 124 ]
  grep -qxF -- "rm" "$FAKE_PODMAN_LOG"
}

@test "sandbox_secret_sync feeds the token on stdin, not argv" {
  sandbox_secret_sync
  grep -qxF -- "--replace" "$FAKE_PODMAN_LOG"
  grep -qxF -- "igor-claude-token" "$FAKE_PODMAN_LOG"
  ! grep -q 'SECRETVALUE' "$FAKE_PODMAN_LOG"
  grep -q 'SECRETVALUE' "$FAKE_PODMAN_LOG.stdin"
}

@test "sandbox_image builds a content-addressed tag when missing" {
  FAKE_PODMAN_IMAGE_EXISTS=1 run sandbox_image
  [ "$status" -eq 0 ]
  [[ "$output" =~ ^localhost/igor-agent:[0-9a-f]{12}$ ]]
  grep -qxF build "$FAKE_PODMAN_LOG"
}

@test "sandbox_egress_up writes the allowlist filter and always includes the model API" {
  sandbox_egress_up registry.npmjs.org
  f="$IGOR_STATE_DIR/egress/filter"
  grep -qxF '^api\.anthropic\.com$' "$f"
  grep -qxF '^registry\.npmjs\.org$' "$f"
  grep -qxF -- "--internal" "$FAKE_PODMAN_LOG"
}

# ---- real podman (box only) ----
real() {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 (real podman)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME"
  export IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
}

@test "podman: container cannot read the host home" {
  real
  canary="$REAL_HOME/.igor-canary-$$"; echo secret > "$canary"
  run sandbox_run "$WORK" 60 "$OUT" -- cat "$canary"
  command rm -f "$canary"
  [ "$status" -ne 0 ]
  [[ "$output" != *secret* ]]
}

@test "podman: /work is writable, root fs is not" {
  real
  run sandbox_run "$WORK" 60 "$OUT" -- bash -c 'touch /work/ok && touch /out/ok && ! touch /usr/nope && ! touch /etc/nope'
  [ "$status" -eq 0 ]
  [ -e "$WORK/ok" ] && [ -e "$OUT/ok" ]
}

@test "podman: egress allows api.anthropic.com and denies example.com" {
  real
  sandbox_egress_up
  run sandbox_run "$WORK" 90 "$OUT" -- bash -c \
    'curl -sS -m 30 -o /dev/null -w "%{http_code}" https://api.anthropic.com/ && echo && ! curl -sS -m 30 -o /dev/null https://example.com/'
  echo "$output"
  [ "$status" -eq 0 ]
  run sandbox_egress_denied
  [[ "$output" == *example.com* ]]
}

@test "podman: a direct connection that bypasses the proxy fails" {
  real
  sandbox_egress_up
  run sandbox_run "$WORK" 60 "$OUT" -- curl --noproxy '*' -sS -m 15 -o /dev/null https://api.anthropic.com
  [ "$status" -ne 0 ]
}
