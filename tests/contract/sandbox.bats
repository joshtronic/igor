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
           --memory=4g --memory-swap=4g --read-only --network=igor-agents --userns=keep-id; do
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

@test "any nonzero exit force-removes the container (e.g. 141 from a closed pipe)" {
  export FAKE_PODMAN_EXIT=141
  run sandbox_run "$WORK" 30 "$OUT" -- true
  [ "$status" -eq 141 ]
  grep -qx 'rm' "$FAKE_PODMAN_LOG"
  grep -qx -- "-f" "$FAKE_PODMAN_LOG"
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
  [ "$(cat "$OUT.exit")" = 3 ]
  run_argv | tail -2 | grep -qx hi
}

@test "timeout kills the container and records exit 124" {
  export FAKE_PODMAN_SLEEP=30 IGOR_SANDBOX_KILL_AFTER_S=1
  run sandbox_run "$WORK" 1 "$OUT" -- sleep 99
  [ "$status" -eq 124 ]
  [ "$(cat "$OUT.exit")" = 124 ]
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

@test "a hostile /out/.exit symlink is not followed" {
  echo precious > "$BATS_TEST_TMPDIR/canary"
  export FAKE_PODMAN_PLANT="$BATS_TEST_TMPDIR/canary"
  sandbox_run "$WORK" 30 "$OUT" -- true
  [ "$(cat "$BATS_TEST_TMPDIR/canary")" = precious ]
  [ "$(cat "$OUT.exit")" = 0 ]
}

@test "egress hosts: only real multi-label DNS names are accepted" {
  run sandbox_egress_up registry.npmjs.org Example.COM
  [ "$status" -eq 0 ]
  grep -qxF '^example\.com$' "$IGOR_STATE_DIR/egress/filter"
  for h in 127.0.0.1 10.0.0.5 169.254.169.254 '::1' '[::1]' localhost intranet \
           host.containers.internal foo.internal foo.local nas.lan x.localdomain \
           x.home.arpa 'a b.com' '' 'evil.com/x' '-a.com' 'a..com' 'x.123'; do
    run sandbox_egress_up registry.npmjs.org "$h"
    [ "$status" -ne 0 ] || { echo "accepted: '$h'"; false; }
  done
}

@test "egress_up recreates a network that is not internal / has DNS / wrong subnet" {
  for v in "FAKE_PODMAN_NET_INTERNAL=false" "FAKE_PODMAN_NET_DNS=true" "FAKE_PODMAN_NET_SUBNET=10.1.0.0/24"; do
    : > "$FAKE_PODMAN_LOG"
    env "$v" FAKE_PODMAN_EXISTS=0 bash -c 'source "$1/lib/core.sh"; source "$1/lib/adapters/sandbox/podman.sh"; sandbox_egress_up' _ "$IGOR_ROOT"
    grep -qxF rm "$FAKE_PODMAN_LOG" && grep -qxF -- "--disable-dns" "$FAKE_PODMAN_LOG" || { echo "not recreated for $v"; false; }
    grep -A1 -x network "$FAKE_PODMAN_LOG" | grep -qx rm
  done
}

@test "sandbox_run refuses unless the network is internal and the proxy is running" {
  FAKE_PODMAN_PROXY_RUNNING=false run sandbox_run "$WORK" 30 "$OUT" -- true
  [ "$status" -ne 0 ]
  [[ "$output" == *igor-egress* ]]
  ! grep -qx run "$FAKE_PODMAN_LOG"
  : > "$FAKE_PODMAN_LOG"
  FAKE_PODMAN_NET_INTERNAL=false run sandbox_run "$WORK" 30 "$OUT" -- true
  [ "$status" -ne 0 ]
  [[ "$output" == *internal* ]]
  ! grep -qx run "$FAKE_PODMAN_LOG"
}

@test "TERM to a running sandbox_run removes the container" {
  export FAKE_PODMAN_SLEEP=5
  ( sandbox_run "$WORK" 60 "$OUT" -- sleep 99 ) >/dev/null 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do grep -qx run "$FAKE_PODMAN_LOG" 2>/dev/null && break; sleep 0.1; done
  kill -TERM "$pid"
  wait "$pid" || true
  awk 'BEGIN{RS="--- podman\n"} /^rm\n/{print}' "$FAKE_PODMAN_LOG" | grep -q 'igor-run-'
  awk 'BEGIN{RS="--- podman\n"} /^rm\n/{print}' "$FAKE_PODMAN_LOG" | grep -qx -- '--time=0\|0'
}

@test "the timeout path force-removes with --time 0, and a quick 137 is not reported as a timeout" {
  export FAKE_PODMAN_SLEEP=30 IGOR_SANDBOX_KILL_AFTER_S=1
  run sandbox_run "$WORK" 1 "$OUT" -- sleep 99
  [ "$status" -eq 124 ]
  awk 'BEGIN{RS="--- podman\n"} /^rm\n/{print}' "$FAKE_PODMAN_LOG" | grep -qx -- '--time=0\|0'
  export FAKE_PODMAN_SLEEP=0 FAKE_PODMAN_EXIT=137
  unset FAKE_PODMAN_SLEEP
  run sandbox_run "$WORK" 30 "$OUT" -- true
  [ "$status" -eq 137 ]
  [ "$(cat "$OUT.exit")" = 137 ]
}

@test "egress_up reaps stale igor-run containers of dead harnesses only" {
  dead=$(sh -c 'echo $$')
  export FAKE_PODMAN_PS="igor-run-$dead-1
igor-run-$$-2"
  sandbox_egress_up
  grep -qxF "igor-run-$dead-1" "$FAKE_PODMAN_LOG"
  ! grep -qxF "igor-run-$$-2" "$FAKE_PODMAN_LOG"
}

@test "a caller's TERM trap still runs when TERM arrives mid-run, and the container is removed" {
  export FAKE_PODMAN_SLEEP=5
  marker="$BATS_TEST_TMPDIR/marker"
  ( trap 'echo caller-term >> "$marker"' TERM; sandbox_run "$WORK" 60 "$OUT" -- sleep 99 ) >/dev/null 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do grep -qx run "$FAKE_PODMAN_LOG" 2>/dev/null && break; sleep 0.1; done
  kill -TERM "$pid"
  wait "$pid" || true
  grep -qx caller-term "$marker"
  awk 'BEGIN{RS="--- podman\n"} /^rm\n/{print}' "$FAKE_PODMAN_LOG" | grep -q 'igor-run-'
}

# A caller that ignores a signal keeps ignoring it: the run is aborted (client
# stopped, container removed, sandbox_run returns 128+signal) but the caller lives.
# (HUP here: async subshells start with INT ignored, which cannot be trapped.)
@test "a caller that ignores a signal is not killed by it mid-run" {
  export FAKE_PODMAN_SLEEP=5
  ( trap '' HUP; sandbox_run "$WORK" 60 "$OUT" -- sleep 99 || echo "survived rc=$?" > "$BATS_TEST_TMPDIR/alive" ) >/dev/null 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do grep -qx run "$FAKE_PODMAN_LOG" 2>/dev/null && break; sleep 0.1; done
  kill -HUP "$pid"
  wait "$pid" || true   # survival is proven by the marker the caller writes afterwards
  grep -q "survived rc=129"  "$BATS_TEST_TMPDIR/alive"
  awk 'BEGIN{RS="--- podman\n"} /^rm\n/{print}' "$FAKE_PODMAN_LOG" | grep -q 'igor-run-'
}

@test "a trailing slash on OUT_DIR does not put the exit file inside /out" {
  sandbox_run "$WORK" 30 "$OUT/" -- true
  [ -e "$OUT.exit" ]
  [ ! -e "$OUT/.exit" ]
}

# ---- real podman (box only) ----
real() {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 (real podman)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME"
  export IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
  sandbox_egress_up
}

@test "podman: container cannot read the host home" {
  real
  canary="$REAL_HOME/.igor-canary-$$"; echo secret > "$canary"
  run sandbox_run "$WORK" 60 "$OUT" -- cat "$canary"
  command rm -f "$canary"
  [ "$status" -ne 0 ]
  [[ "$output" != *secret* ]]
}

@test "podman: memory limit includes swap (6GB allocation is OOM-killed)" {
  real
  run sandbox_run "$WORK" 90 "$OUT" -- bash -c 'x=$(head -c 6000000000 /dev/zero | tr "\0" a); echo done'
  [ "$status" -ne 0 ]
  [[ "$output" != *done* ]]
}

@test "podman: /work is writable, root fs is not" {
  real
  run sandbox_run "$WORK" 60 "$OUT" -- bash -c 'touch /work/ok && touch /out/ok && ! touch /usr/nope && ! touch /etc/nope'
  [ "$status" -eq 0 ]
  [ -e "$WORK/ok" ] && [ -e "$OUT/ok" ]
}

@test "podman: egress allows api.anthropic.com and denies example.com" {
  real
  run sandbox_run "$WORK" 90 "$OUT" -- bash -c \
    'curl -sS -m 30 -o /dev/null -w "%{http_code}" https://api.anthropic.com/ && echo && ! curl -sS -m 30 -o /dev/null https://example.com/'
  echo "$output"
  [ "$status" -eq 0 ]
  run sandbox_egress_denied
  [[ "$output" == *example.com* ]]
}

@test "podman: a direct connection that bypasses the proxy fails" {
  real
  run sandbox_run "$WORK" 60 "$OUT" -- curl --noproxy '*' -sS -m 15 -o /dev/null https://api.anthropic.com
  [ "$status" -ne 0 ]
}

@test "podman: no direct route even to an IP literal or a pinned name" {
  real
  ip=$(getent ahostsv4 api.anthropic.com | awk 'NR==1{print $1}')
  [ -n "$ip" ]
  run sandbox_run "$WORK" 60 "$OUT" -- curl --noproxy '*' -sS -m 10 -o /dev/null https://1.1.1.1
  [ "$status" -ne 0 ]
  run sandbox_run "$WORK" 60 "$OUT" -- curl --noproxy '*' -sS -m 10 -o /dev/null --resolve "api.anthropic.com:443:$ip" https://api.anthropic.com
  [ "$status" -ne 0 ]
}

@test "podman: the proxy refuses other ports, IP literals and look-alike names" {
  real
  for t in api.anthropic.com:22 1.1.1.1:443 api.anthropic.com.evil.com:443; do
    run sandbox_run "$WORK" 60 "$OUT" -- bash -c "curl -sS -m 15 -x http://igor-egress:8888 -o /dev/null https://$t"
    echo "$t -> $status $output"
    [ "$status" -eq 56 ] || { echo "not refused by proxy: $t"; false; }
    [[ "$output" == *"CONNECT tunnel failed, response 403"* ]] || { echo "no 403 for $t"; false; }
  done
  run sandbox_egress_denied
  [[ "$output" == *api.anthropic.com.evil.com* ]]
}
