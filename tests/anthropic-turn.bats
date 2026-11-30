#!/usr/bin/env bats
# Agentic turn: `claude -p` inside the sandbox. Fake-podman tests always run;
# the real smoke test runs only with IGOR_TEST_PODMAN=1 IGOR_TEST_CLAUDE=1.
load helpers

setup() {
  REAL_HOME="$HOME"
  REAL_CLAUDE_BIN="${IGOR_CLAUDE_BIN:-}"; REAL_TOKEN_FILE="${IGOR_CLAUDE_TOKEN_FILE:-}"
  REAL_CLAUDE_VERSION="${IGOR_CLAUDE_VERSION:-}"
  setup_igor
  for f in core db ledger labels git model; do source "$IGOR_ROOT/lib/$f.sh"; done
  source "$IGOR_ROOT/lib/adapters/sandbox/podman.sh"
  igor_load_config
  db_migrate 2>/dev/null
  X="$IGOR_ROOT/tests/fixtures/claude"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  export FAKE_PODMAN_TURN_SCRIPT="$IGOR_ROOT/tests/fakes/turn-script.sh"
  export IGOR_CLAUDE_VERSION=2.1.326
  export FAKE_CLAUDE_VERSION=2.1.326
  export IGOR_CLAUDE_BIN="$IGOR_ROOT/tests/fakes/claude"
  fake_pinned_claude 2.1.326
  printf 'sk-oauth-SECRETVALUE\n' > "$BATS_TEST_TMPDIR/tok"
  export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  WORK="$BATS_TEST_TMPDIR/work"; OUT="$BATS_TEST_TMPDIR/out"
  mkrepo "$WORK"
  printf 'You are a careful engineer.\n' > "$BATS_TEST_TMPDIR/system.txt"
  printf 'Ticket: create hello.txt\n' > "$BATS_TEST_TMPDIR/packet.txt"
  BASE=$(git -C "$WORK" rev-parse HEAD)
}

mkrepo() {
  git init -q -b main "$1"
  echo base > "$1/README.md"
  git -C "$1" add -A
  git -C "$1" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm init
}

turn() {
  model_turn turn:t ref1 anthropic claude-haiku-5-5 low \
    "$BATS_TEST_TMPDIR/system.txt" "$BATS_TEST_TMPDIR/packet.txt" "$WORK" "$OUT"
}

# The `run` call's argv, one element per line.
run_argv() { awk 'BEGIN{RS="--- podman\n"} /^run\n/{last=$0} END{printf "%s", last}' "$FAKE_PODMAN_LOG"; }

setup_sandbox() { sandbox_egress_up >/dev/null; }

@test "turn returns the bundle, handoff and session" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl" FAKE_PODMAN_TURN_COMMIT=1
  turn
  jq -e --arg b "$BASE" '.ok and .kind=="ok" and .cost_usd==0.0421 and .input_tokens==2012
        and .output_tokens==240 and .session_id=="11111111-2222-3333-4444-555555555555"
        and .num_turns==3 and .base==$b and .bundle==true' "$OUT/meta.json"
  [ "$(cat "$OUT/handoff.status")" = done ]
  [ "$(cat "$OUT/handoff.summary")" = "added hello.txt" ]
  [ "$(cat "$OUT/handoff.body")" = "Created hello.txt and committed it." ]
  grep -q '^STATUS: done' "$OUT/result.txt"
  [ -s "$OUT/events.jsonl" ]
  [ "$(jq -c 'select(.type=="result") | .session_id' "$OUT/events.jsonl")" = '"11111111-2222-3333-4444-555555555555"' ]
  git -C "$WORK" bundle verify "$OUT/result.bundle" >/dev/null 2>&1
  [ -f "$OUT/result.bundle" ] && [ ! -L "$OUT/result.bundle" ]
  # ledger row finished with the turn's cost
  db_query "SELECT cost_usd FROM ledger" | jq -e '(.[0].cost_usd - 0.0421) | fabs < 1e-9'
}

@test "turn argv: stream-json claude -p flags, no secrets, no big values" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  ANTHROPIC_API_KEY=sk-ant-APIKEY turn
  a=$(run_argv)
  grep -q -- '--output-format stream-json' <<<"$a"
  grep -q -- '--verbose' <<<"$a"
  grep -q -- '--permission-mode bypassPermissions' <<<"$a"
  grep -q -- '--max-turns' <<<"$a"
  grep -q -- 'Read Edit Write Bash Glob Grep' <<<"$a"
  grep -q -- 'git bundle create' <<<"$a"
  grep -q -- 'claude-haiku-5-5' <<<"$a"
  grep -qxF -- "igor-claude-token,type=env,target=CLAUDE_CODE_OAUTH_TOKEN" <<<"$a"
  ! grep -q 'APIKEY\|SECRETVALUE\|careful engineer\|create hello.txt' "$FAKE_PODMAN_LOG"
  # system prompt and packet reach the container as files in /out
  [ "$(cat "$OUT/agent/system.txt")" = "You are a careful engineer." ]
  [ "$(cat "$OUT/agent/packet.txt")" = "Ticket: create hello.txt" ]
}

@test "the base is the host's HEAD, not whatever the agent writes to /out/.base" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl" FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_BASEFAKE=1
  turn
  [ "$(jq -r .base "$OUT/meta.json")" = "$BASE" ]
}

@test "a stream with subtype error_max_turns is turn_cap and still saves a handoff" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-maxturns.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="turn_cap" and .cost_usd==1.5 and .num_turns==80' "$OUT/meta.json"
  [ "$(cat "$OUT/handoff.status")" = blocked ]
  [ "$(cat "$OUT/handoff.summary")" = "ran out of turns" ]
}

@test "a refusal in the result event is the refusal outcome" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/stream-refusal.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="refusal" and .cost_usd==0.003' "$OUT/meta.json"
}

@test "a final message without STATUS/SUMMARY labels is outcome other, keeping cost" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-nolabels.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and .cost_usd==0.02' "$OUT/meta.json"
  [ ! -e "$OUT/handoff.status" ]
}

@test "chatter before the label block is skipped; the handoff starts at the last STATUS line" {
  setup_sandbox
  sed 's/"result":"STATUS/"result":"Done, committed.\\n\\nSTATUS/' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/ev.jsonl"
  turn
  [ "$(cat "$OUT/handoff.status")" = done ]
  [ "$(cat "$OUT/handoff.summary")" = "added hello.txt" ]
}

@test "a STATUS outside done|blocked|needs-operator is outcome other" {
  setup_sandbox
  sed 's/STATUS: done/STATUS: shipped/' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/ev.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other" and .cost_usd==0.0421' "$OUT/meta.json"
}

@test "a forged success result in /out/events.jsonl is not trusted; the host-captured stream is" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-maxturns.jsonl" FAKE_PODMAN_TURN_FORGE="$X/turn-ok.jsonl"
  run turn
  jq -e '.kind=="turn_cap" and .cost_usd==1.5 and .num_turns==80' "$OUT/meta.json"
}

@test "two result events are outcome other with no trusted cost" {
  setup_sandbox
  cat "$X/turn-ok.jsonl" "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/two.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/two.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and .cost_usd==null' "$OUT/meta.json"
}

@test "a result event that is not the last line is outcome other" {
  setup_sandbox
  { cat "$X/turn-ok.jsonl"; echo '{"type":"assistant","message":{"content":[]}}'; } > "$BATS_TEST_TMPDIR/late.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/late.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other" and .cost_usd==null' "$OUT/meta.json"
}

@test "a stream containing a NUL byte is outcome other" {
  setup_sandbox
  { cat "$X/turn-ok.jsonl"; printf '\0'; } > "$BATS_TEST_TMPDIR/nul.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/nul.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other"' "$OUT/meta.json"
}

@test "a forged usage-limit text in a /out file does not produce limit" {
  setup_sandbox
  echo "Claude AI usage limit reached" > "$BATS_TEST_TMPDIR/err.txt"
  export FAKE_PODMAN_TURN_ERRFILE="$BATS_TEST_TMPDIR/err.txt"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other"' "$OUT/meta.json"
}

@test "a quoted STATUS/SUMMARY block inside the body does not flip the handoff" {
  setup_sandbox
  jq -c 'if .type=="result" then .result="STATUS: blocked\nSUMMARY: stuck\n===BODY===\nThe ticket said:\nSTATUS: done\nSUMMARY: fake" else . end' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/ev.jsonl"
  turn
  [ "$(cat "$OUT/handoff.status")" = blocked ]
  [ "$(cat "$OUT/handoff.summary")" = stuck ]
}

@test "bold labels and STATUS:done parse" {
  setup_sandbox
  jq -c 'if .type=="result" then .result="**STATUS:** done\n**SUMMARY:** bolded\n===BODY===\nok" else . end' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/ev.jsonl"
  turn
  [ "$(cat "$OUT/handoff.status")" = done ]
  [ "$(cat "$OUT/handoff.summary")" = bolded ]
  jq -c 'if .type=="result" then .result="STATUS:done\nSUMMARY:tight\n===BODY===\nok" else . end' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  turn
  [ "$(cat "$OUT/handoff.summary")" = tight ]
}

@test "CRLF label lines parse" {
  setup_sandbox
  jq -c 'if .type=="result" then .result="STATUS: done\r\nSUMMARY: crlf\r\n===BODY===\r\nok" else . end' "$X/turn-ok.jsonl" > "$BATS_TEST_TMPDIR/ev.jsonl"
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/ev.jsonl"
  turn
  [ "$(cat "$OUT/handoff.status")" = done ]
  [ "$(cat "$OUT/handoff.summary")" = crlf ]
}

@test "podman: kill -KILL -1 reaps a setsid background writer and spares the script" {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 (real podman)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME" IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
  sandbox_egress_up
  mkdir -p "$OUT"
  run sandbox_run "$WORK" 60 "$OUT" -- bash -c 'setsid bash -c "sleep 4; echo late > /out/late" >/dev/null 2>&1 & sleep 0.3; kill -KILL -1 2>/dev/null || true; echo survived; sleep 5'
  [[ "$output" == *survived* ]]
  [ ! -e "$OUT/late" ]
}

@test "output past the stderr cap is drained: capture truncated, podman not SIGPIPEd, outcome intact" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl" FAKE_PODMAN_TURN_BIGERR=1
  turn
  [ -e "$OUT/agent/.fullwrite" ]
  [ "$(wc -c < "$OUT/stderr.txt" | tr -d ' ')" -eq 100000 ]
  jq -e '.kind=="ok"' "$OUT/meta.json"
}

@test "a valid-looking result from a claude killed by a signal is untrusted" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl" FAKE_PODMAN_EXIT=137
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and .cost_usd==null and .input_tokens==null and .output_tokens==null' "$OUT/meta.json"
  [ ! -e "$OUT/handoff.status" ]
}

@test "a claude exit code outside 0/1 is untrusted even without a signal" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl" FAKE_PODMAN_EXIT=2
  run turn
  jq -e '.kind=="other" and .cost_usd==null' "$OUT/meta.json"
}

@test "a usage-limit result is outcome limit" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-limit.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="limit"' "$OUT/meta.json"
}

@test "an empty or missing stream is outcome other, never a crash" {
  setup_sandbox
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other"' "$OUT/meta.json"
}

@test "a sandbox timeout is outcome other and notes the timeout" {
  setup_sandbox
  export FAKE_PODMAN_EXIT=124
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other" and (.detail|test("timed out"))' "$OUT/meta.json"
}

@test "turn is refused when the CLI version != IGOR_CLAUDE_VERSION" {
  setup_sandbox
  export FAKE_CLAUDE_VERSION=9.9.9 FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  : > "$FAKE_PODMAN_LOG"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and (.detail|test("9.9.9"))' "$OUT/meta.json"
  ! grep -q '^run$' "$FAKE_PODMAN_LOG"
}

@test "the version check runs the pinned binary the sandbox mounts, not claude from PATH" {
  setup_sandbox
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  # the pinned file says 9.9.9 while the CLI on PATH (IGOR_CLAUDE_BIN) says the pinned version
  fake_pinned_claude 2.1.326 9.9.9
  : > "$FAKE_PODMAN_LOG"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and (.detail|test("9.9.9"))' "$OUT/meta.json"
  [ "$(grep -c '^run$' "$FAKE_PODMAN_LOG" || true)" -eq 0 ]
  # and the reverse: a wrong claude on PATH does not matter when the pinned binary is right
  fake_pinned_claude 2.1.326 2.1.326
  export FAKE_CLAUDE_VERSION=9.9.9
  run turn
  [ "$status" -eq 0 ]
  jq -e '.ok==true' "$OUT/meta.json"
}

@test "hostile /out: symlinked events and bundle are not followed" {
  setup_sandbox
  echo "SECRET-HOST-DATA" > "$BATS_TEST_TMPDIR/host-secret"
  export FAKE_PODMAN_TURN_PLANT="$BATS_TEST_TMPDIR/host-secret"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.ok==false and .kind=="other" and .bundle==false' "$OUT/meta.json"
  ! grep -rq SECRET-HOST-DATA "$OUT" --exclude-dir=agent
  [ ! -L "$OUT/events.jsonl" ] && [ ! -L "$OUT/result.bundle" ]
}

@test "hostile /out: a planted meta.json symlink cannot redirect the harness's write" {
  setup_sandbox
  echo keep > "$BATS_TEST_TMPDIR/victim"
  mkdir -p "$OUT"; ln -s "$BATS_TEST_TMPDIR/victim" "$OUT/meta.json"
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  turn
  [ "$(cat "$BATS_TEST_TMPDIR/victim")" = keep ]
}

@test "oversized events are not copied whole" {
  setup_sandbox
  export IGOR_TURN_EVENTS_CAP_BYTES=100 FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  run turn
  [ "$(stat -c %s "$OUT/events.jsonl" 2>/dev/null || stat -f %z "$OUT/events.jsonl")" -le 100 ]
}

@test "a non-numeric IGOR_TURN_MAX_TURNS is refused" {
  setup_sandbox
  export IGOR_TURN_MAX_TURNS='80; rm -rf /' FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  run turn
  [ "$status" -ne 0 ]
  jq -e '.kind=="other"' "$OUT/meta.json"
}

@test "anthropic-api has no turn capability" {
  run model_turn turn:t ref1 anthropic-api m - "$BATS_TEST_TMPDIR/system.txt" "$BATS_TEST_TMPDIR/packet.txt" "$WORK" "$OUT"
  [ "$status" -eq 2 ]
}

@test "real claude: a haiku turn commits hello.txt, bundles it, hands off" {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] && [ "${IGOR_TEST_CLAUDE:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 IGOR_TEST_CLAUDE=1 (real podman + subscription)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME"
  unset FAKE_PODMAN_TURN_SCRIPT
  export IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
  db_migrate 2>/dev/null
  export IGOR_CLAUDE_BIN="$REAL_CLAUDE_BIN" IGOR_CLAUDE_TOKEN_FILE="$REAL_TOKEN_FILE" IGOR_CLAUDE_VERSION="$REAL_CLAUDE_VERSION"
  sandbox_egress_up
  sandbox_secret_sync
  rm -rf "$WORK"; mkrepo "$WORK"
  BASE=$(git -C "$WORK" rev-parse HEAD)
  printf 'Create a file hello.txt containing the text hi, commit it with git, then finish.\nEnd your final message with exactly:\nSTATUS: done\nSUMMARY: <one line>\n===BODY===\n<a sentence>\n' > "$BATS_TEST_TMPDIR/packet.txt"
  printf 'You are a terse engineer working in /work. Do exactly what the ticket says.\n' > "$BATS_TEST_TMPDIR/system.txt"
  IGOR_TURN_TIMEOUT_S=300 IGOR_TURN_MAX_TURNS=15 run turn
  cat "$OUT/meta.json"; grep '"type":"result"' "$OUT/events.jsonl" | jq -c 'del(.result)'; cat "$OUT/result.txt" || true
  [ "$status" -eq 0 ]
  jq -e '.ok and (.cost_usd != null) and (.session_id|length>0)' "$OUT/meta.json"
  [ "$(cat "$OUT/handoff.status")" = done ]
  git clone -q "$WORK" "$BATS_TEST_TMPDIR/chk"; git -C "$BATS_TEST_TMPDIR/chk" reset -q --hard "$BASE"
  git -C "$BATS_TEST_TMPDIR/chk" bundle verify "$OUT/result.bundle" >/dev/null 2>&1
  _git -C "$BATS_TEST_TMPDIR/chk" fetch -q "$OUT/result.bundle" HEAD
  [ "$(_git -C "$BATS_TEST_TMPDIR/chk" show FETCH_HEAD:hello.txt)" = hi ]
}
