#!/usr/bin/env bash
# lib/adapters/model/anthropic.sh -- Claude via headless `claude -p`.
#
# Bills the operator's subscription: ANTHROPIC_API_KEY is stripped from the
# child (an inherited key silently flips billing to the metered API), and
# --bare is never used (it ignores the subscription login). Each call runs
# in a throwaway cwd with an isolated CLAUDE_CONFIG_DIR, so no personal
# plugins, hooks, skills, memory or MCP servers load. The CLI version is
# pinned (IGOR_CLAUDE_VERSION); a mismatch refuses to run.
#
# Config: IGOR_CLAUDE_VERSION (required), IGOR_CLAUDE_BIN (default claude),
# IGOR_CLAUDE_TOKEN_FILE (long-lived `claude setup-token` token, optional),
# IGOR_CALL_TIMEOUT_S (default 300), IGOR_CHILD_ENV_PASS (extra variable
# names allowed through to the child; tests use it for the fake CLI).
#
# The child environment is an allowlist: everything else the harness holds
# (other tokens, ANTHROPIC_BASE_URL and friends that reroute billing) is
# dropped. The OAuth token is exported inside a subshell, never placed on
# any process's argv.

_ANTHROPIC_ENV_ALLOW="PATH HOME USER LOGNAME LANG LC_ALL LC_CTYPE TERM TMPDIR TZ"


# No judge capability: decisions go to the metered API or Jev, never claude -p
# (it wraps every call in a full agent session: slower and noisier to measure).
anthropic_capabilities() { echo "call turn effort cost tokens"; }

_ANTHROPIC_SRC="${BASH_SOURCE[0]}"

# _anthropic_cli_version -- the claude CLI's own version (what IGOR_CLAUDE_VERSION pins).
_anthropic_cli_version() { "${IGOR_CLAUDE_BIN:-claude}" --version 2>/dev/null | awk 'NR==1{print $1}'; }

# _anthropic_pinned_version -- the version the pinned binary (the file podman
# mounts into the sandbox) reports, which is what a turn will really run.
_anthropic_pinned_version() {
  local bin; bin=$(claude_pinned_bin 2>/dev/null) || return 0
  [ -x "$bin" ] || return 0
  "$bin" --version 2>/dev/null </dev/null | awk 'NR==1{print $1}'
}

# anthropic_version -- CLI version plus a hash of this adapter's code, so a
# change to the wrapper prompts or flags busts eval caches like a CLI upgrade.
anthropic_version() { printf '%s+%s\n' "$(_anthropic_cli_version)" "$(sha256_hex < "$_ANTHROPIC_SRC" | cut -c1-8)"; }

# _anthropic_classify TEXT -- limit | auth | other (patterns proven in v1).
_anthropic_classify() {
  if grep -qiE 'usage limit|rate.?limit|limit (reached|exceeded)|out of extra usage|extra usage' <<<"$1"; then
    echo limit
  elif grep -qiE 'not logged in|logged out|/login|log in again|oauth|authentication|unauthorized|invalid (api key|bearer)|revoked|credit balance|billing' <<<"$1"; then
    echo auth
  else
    echo other
  fi
}

# _anthropic_run MODEL EFFORT SYSTEM_TEXT USER_FILE OUT_DIR
_anthropic_run() {
  local model="$1" effort="$2" system="$3" user="$4" out="$5"
  local bin="${IGOR_CLAUDE_BIN:-claude}" start ver scratch envelope rc=0 err kind lat
  start=$(now_ms)
  mkdir -p "$out"
  ver=$(_anthropic_cli_version)
  if [ -z "${IGOR_CLAUDE_VERSION:-}" ] || [ "$ver" != "$IGOR_CLAUDE_VERSION" ]; then
    model_meta_write "$out" false other null null null 0 \
      "claude version ${ver:-missing} != pinned ${IGOR_CLAUDE_VERSION:-unset}"
    return 1
  fi
  local -a args=(-p --model "$model" --system-prompt "$system" --tools ""
                 --strict-mcp-config --no-session-persistence --output-format json)
  [ "$effort" != "-" ] && args+=(--effort "$effort")
  local token_file="${IGOR_CLAUDE_TOKEN_FILE:-}"
  if [ -n "$token_file" ] && [ ! -r "$token_file" ]; then
    model_meta_write "$out" false auth null null null 0 "token file unreadable: $token_file"
    return 1
  fi
  [[ "$user" = /* ]] || user="$PWD/$user"
  local cfg="$IGOR_STATE_DIR/claude-config"
  [[ "$cfg" = /* ]] || cfg="$PWD/$cfg"
  mkdir -p "$cfg"
  scratch=$(mktemp -d)
  envelope=$(
    allow=" $_ANTHROPIC_ENV_ALLOW ${IGOR_CHILD_ENV_PASS:-} "
    for v in $(compgen -e); do
      [[ "$allow" == *" $v "* ]] || unset "$v" 2>/dev/null || true
    done
    export CLAUDE_CONFIG_DIR="$cfg" DISABLE_AUTOUPDATER=1
    if [ -n "$token_file" ]; then
      CLAUDE_CODE_OAUTH_TOKEN=$(head -n1 "$token_file"); export CLAUDE_CODE_OAUTH_TOKEN
    fi
    cd "$scratch" || exit 1
    # Redirects live inside the substitution: ones on the assignment would
    # apply after it ran, handing claude the caller's stdin and stderr.
    exec timeout "${IGOR_CALL_TIMEOUT_S:-300}" "$bin" "${args[@]}" < "$user" 2>"$scratch/stderr"
  ) || rc=$?
  lat=$(( $(now_ms) - start ))
  if ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"$envelope"; then
    err="$(head -c 300 <<<"$envelope") $(head -c 300 "$scratch/stderr")"
    model_meta_write "$out" false "$(_anthropic_classify "$err")" null null null "$lat" \
      "non-JSON output (rc=$rc): ${err:0:400}"
    command rm -rf "$scratch"
    return 1
  fi
  if [ "$rc" -ne 0 ] || [ "$(jq -r '.is_error // false' <<<"$envelope")" = true ]; then
    err="$(jq -r '.result // empty' <<<"$envelope") $(head -c 300 "$scratch/stderr")"
    kind=$(_anthropic_classify "$err")
    model_meta_write "$out" false "$kind" null null null "$lat" "rc=$rc: ${err:0:300}"
    command rm -rf "$scratch"
    return 1
  fi
  command rm -rf "$scratch"
  jq -r '.result // ""' <<<"$envelope" > "$out/result.txt"
  model_meta_write "$out" true ok \
    "$(jq '.total_cost_usd // null' <<<"$envelope")" \
    "$(jq '.usage | if (.input_tokens | type) == "number"
           then .input_tokens + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)
           else null end' <<<"$envelope")" \
    "$(jq '.usage.output_tokens // null' <<<"$envelope")" \
    "$lat" "ok"
  model_meta_set "$out" model_resolved "$(jq '(.modelUsage // {} | keys | first) // .model // null' <<<"$envelope")"
}

# anthropic_call MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
anthropic_call() { _anthropic_run "$1" "$2" "$(cat "$3")" "$4" "$5"; }

# --- agentic turn ----------------------------------------------------------
#
# anthropic_turn MODEL EFFORT SYSTEM_FILE PACKET_FILE WORKDIR OUT_DIR
#
# Runs `claude -p` inside the sandbox on WORKDIR (a fresh clone; the caller has
# run sandbox_egress_up and sandbox_secret_sync). The container's /out is the
# hostile subdirectory OUT_DIR/agent; nothing there is trusted. After the run
# the harness copies what it needs into OUT_DIR itself (refusing symlinks and
# non-regular files, capping sizes) and never reads, runs or writes through
# anything in /out or /work again:
#   events.jsonl   stream-json events (first IGOR_TURN_EVENTS_CAP_BYTES, default 50MB; an overrun loses the result, so outcome other)
#   result.txt     the result event's final message (capped at 1MB)
#   handoff.{status,summary,body}   parsed label lines (STATUS: done|blocked|needs-operator)
#   result.bundle  git bundle BASE..HEAD, if the agent made commits
#   meta.json      outcome kind ok|limit|auth|refusal|turn_cap|other, cost, tokens,
#                  latency, plus session_id, num_turns, base (host-recorded), bundle
# Outcome and cost come only from claude's stdout, which the host captures
# into OUT_DIR/events.jsonl (outside /out); nothing the agent can write to
# /out is read for them. The stream must hold exactly one `result` event,
# as the last non-empty line, with no NUL bytes, else the outcome is `other`
# with no trusted cost. limit/auth are classified from the result event's text
# or the host-captured stderr only.
# Residual risk: the agent runs as the same uid as claude inside the container,
# so in theory it could write claude's own stdout pipe via /proc/<pid>/fd/1;
# the strict single-last-result check is the mitigation. Truly unforgeable
# metering needs a uid split or proxy-side accounting (future).
# Config: IGOR_TURN_TIMEOUT_S (1800), IGOR_TURN_MAX_TURNS (80; 0 = no cap),
# IGOR_TURN_BUNDLE_CAP_BYTES (500MB),
# IGOR_TURN_MAX_BUDGET_USD (optional claude --max-budget-usd; outcome budget). The model's text is never JSON.

# The fixed script the container runs; all values arrive as positional args.
# claude's stream goes to the container's stdout (captured by the host), never
# to /out. As soon as claude returns, every other process is killed so a
# detached agent writer cannot touch /out or .git while the bundle is made.
# shellcheck disable=SC2016  # runs in the container; nothing here should expand on the host
_ANTHROPIC_TURN_SCRIPT='
export GIT_AUTHOR_NAME="$5" GIT_AUTHOR_EMAIL="$6" GIT_COMMITTER_NAME="$5" GIT_COMMITTER_EMAIL="$6"
git config --global --add safe.directory /work
args=(-p --model "$1" --output-format stream-json --verbose
      --permission-mode bypassPermissions --allowedTools "Read Edit Write Bash Glob Grep"
      --system-prompt-file /out/system.txt)
if [ "$3" != 0 ]; then args+=(--max-turns "$3"); fi
if [ -n "$7" ]; then args+=(--max-budget-usd "$7"); fi
if [ "$2" != - ]; then args+=(--effort "$2"); fi
claude "${args[@]}" < /out/packet.txt
crc=$?
kill -KILL -1 2>/dev/null || true
git bundle create /out/result.bundle "$4..HEAD" > /dev/null 2>&1 || true
exit "$crc"
'

# _turn_copy SRC DST MODE CAP -- copy a regular, non-symlink file; MODE tail|whole.
_turn_copy() {
  local src="$1" dst="$2" mode="$3" cap="$4" size
  { [ -f "$src" ] && [ ! -L "$src" ]; } || return 1
  size=$(wc -c < "$src") || return 1
  if [ "$mode" = whole ]; then
    [ "$size" -le "$cap" ] || return 1
    cat -- "$src" > "$dst"
  else
    tail -c "$cap" -- "$src" > "$dst"
  fi
}

# _turn_fail OUT KIND DETAIL [LAT]
_turn_fail() {
  model_meta_write "$1" false "$2" null null null "${4:-0}" "$3"
  return 1
}

anthropic_turn() {
  local model="$1" effort="$2" sysf="$3" packet="$4" work="$5" out="$6"
  local ag="$out/agent" start lat ver base rc=0 maxturns tmo
  start=$(now_ms)
  mkdir -p "$out"
  command rm -f "$out"/handoff.status "$out"/handoff.summary "$out"/handoff.body \
    "$out"/events.jsonl "$out"/result.bundle "$out"/result.txt
  ver=$(_anthropic_pinned_version)
  if [ -z "${IGOR_CLAUDE_VERSION:-}" ] || [ "$ver" != "$IGOR_CLAUDE_VERSION" ]; then
    _turn_fail "$out" other "claude version ${ver:-missing} != pinned ${IGOR_CLAUDE_VERSION:-unset}"; return 1
  fi
  maxturns="${IGOR_TURN_MAX_TURNS:-80}"
  [[ "$maxturns" =~ ^[0-9]+$ ]] || { _turn_fail "$out" other "IGOR_TURN_MAX_TURNS must be a whole number"; return 1; }
  tmo="${IGOR_TURN_TIMEOUT_S:-1800}"
  [[ "$tmo" =~ ^[0-9]+$ ]] || { _turn_fail "$out" other "IGOR_TURN_TIMEOUT_S must be whole seconds"; return 1; }
  if [ -n "${IGOR_CLAUDE_TOKEN_FILE:-}" ] && [ ! -r "$IGOR_CLAUDE_TOKEN_FILE" ]; then
    _turn_fail "$out" auth "token file unreadable: $IGOR_CLAUDE_TOKEN_FILE"; return 1
  fi
  # The base is recorded here, on the host, before any agent code runs.
  base=$(_git -C "$work" rev-parse HEAD 2>/dev/null) || base=""
  if ! [[ "$base" =~ ^[0-9a-f]{40,64}$ ]]; then
    _turn_fail "$out" other "cannot read HEAD of $work"; return 1
  fi
  command rm -rf "$ag" "$ag.exit"
  mkdir -p "$ag"
  if ! cp -- "$sysf" "$ag/system.txt" || ! cp -- "$packet" "$ag/packet.txt"; then
    _turn_fail "$out" other "cannot stage prompts"; return 1
  fi
  printf '%s\n' "$base" > "$ag/.base"

  local ev="$out/events.jsonl" errf="$out/stderr.txt" cap="${IGOR_TURN_EVENTS_CAP_BYTES:-52428800}"
  command rm -f "$ev" "$ev.done" "$errf" "$errf.done"
  sandbox_run "$work" "$tmo" "$ag" --claude -- \
    bash -c "$_ANTHROPIC_TURN_SCRIPT" igor-turn "$model" "$effort" "$maxturns" "$base" \
      "${IGOR_GIT_NAME:-igor}" "${IGOR_GIT_EMAIL:-igor@localhost}" "${IGOR_TURN_MAX_BUDGET_USD:-}" \
    > >({ head -c "$cap" > "$ev"; cat > /dev/null; }; : > "$ev.done") \
    2> >({ head -c 100000 > "$errf"; cat > /dev/null; }; : > "$errf.done") || rc=$?
  for _ in $(seq 1 100); do
    [ -e "$ev.done" ] && [ -e "$errf.done" ] && break
    sleep 0.1
  done
  command rm -f "$ev.done" "$errf.done"
  lat=$(( $(now_ms) - start ))

  # Everything below treats $ag as hostile: copy out regular files only.
  local stderr_txt="" res="" bundle=false valid=false
  stderr_txt=$(head -c 2000 "$errf" 2>/dev/null | tr -d '\0')
  if _turn_copy "$ag/result.bundle" "$out/result.bundle" whole "${IGOR_TURN_BUNDLE_CAP_BYTES:-524288000}"; then
    bundle=true
  else
    command rm -f "$out/result.bundle"
  fi
  # Strict: no NUL, exactly one result event, and it is the last non-empty line.
  if [ -s "$ev" ] && [ "$(tr -d '\0' < "$ev" | wc -c)" = "$(wc -c < "$ev")" ]; then
    local nres lastl
    nres=$(jq -cR 'fromjson? | select(type=="object" and .type=="result")' "$ev" 2>/dev/null | wc -l)
    lastl=$(grep -v '^[[:space:]]*$' "$ev" | tail -n1)
    if [ "$nres" -eq 1 ] && jq -e 'type=="object" and .type=="result"' <<<"$lastl" >/dev/null 2>&1; then
      res="$lastl"; valid=true
    fi
  fi

  # Only claude's normal exits (0 success, 1 error result) vouch for its stream:
  # a signalled or oddly-exiting claude may have had its stdout forged first.
  local trusted=true
  if [ "$rc" != 0 ] && [ "$rc" != 1 ]; then trusted=false; fi
  if [ "$trusted" = false ]; then res=""; fi
  local kind=other ok=false detail="" cost=null tin=null tout=null final="" refused=false
  if [ "$trusted" = true ] && [ -n "$res" ]; then
    cost=$(jq '.total_cost_usd | if type=="number" then . else null end' <<<"$res")
    tin=$(jq '.usage | if (.input_tokens | type) == "number"
              then .input_tokens + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)
              else null end' <<<"$res")
    tout=$(jq '.usage.output_tokens | if type=="number" then . else null end' <<<"$res")
    final=$(jq -r '(.result // "") | if type=="string" then .[0:1048576] else "" end' <<<"$res")
    printf '%s\n' "$final" > "$out/result.txt"
  fi
  if [ "$valid" = true ] && jq -Rr 'fromjson? | select(type=="object")
        | (.stop_reason // .message.stop_reason // "")' "$ev" 2>/dev/null | grep -qx refusal; then
    refused=true
  fi

  local sub is_err
  sub=$(jq -r '.subtype // ""' <<<"${res:-{\}}")
  is_err=$(jq -r '.is_error // false' <<<"${res:-{\}}")
  if [ "$rc" = 124 ]; then
    detail="turn timed out after ${tmo}s"
  elif [ "$trusted" = false ]; then
    detail="claude exited rc=$rc (signalled or abnormal); its stream is untrusted"
  elif [ "$refused" = true ]; then
    kind=refusal; detail="model refused"
  elif [ -z "$res" ]; then
    kind=$(_anthropic_classify "$stderr_txt")
    detail="no single trailing result event (rc=$rc): ${stderr_txt:0:300}"
  elif [ "$sub" = error_max_turns ]; then
    kind=turn_cap; detail="hit --max-turns $maxturns"
  elif [ "$sub" = error_max_budget_usd ]; then
    kind=budget; detail="hit --max-budget-usd ${IGOR_TURN_MAX_BUDGET_USD:-}"
  elif [ "$is_err" = true ]; then
    kind=$(_anthropic_classify "$final $stderr_txt")
    detail="error result (rc=$rc): ${final:0:300}"
  elif [ "$rc" -ne 0 ]; then
    detail="container exited rc=$rc"
  else
    kind=ok
  fi

  # The handoff is parsed from the final message for ok and turn_cap turns.
  local hand status="" summary="" body=""
  if [ "$kind" = ok ] || [ "$kind" = turn_cap ]; then
    # Models add chatter before the labels. The label block is the last STATUS
    # line before the first ===BODY=== (a quoted block in the body never
    # counts); CRLF and bold/space decoration are normalised on label lines only.
    tr -d '\r' < "$out/result.txt" | awk '
      !inbody && /^===BODY===$/ { inbody=1 }
      { if (!inbody && $0 ~ /^[ \t*]*[A-Z][A-Z0-9_]*\**[ \t]*:/) { sub(/^[ \t*]+/, ""); gsub(/\*\*/, "") }
        l[NR]=$0 }
      !inbody && /^STATUS:/ { n=NR }
      END { if (n) for (i=n; i<=NR; i++) print l[i] }' > "$out/handoff.raw"
    if hand=$(labels_parse "$out/handoff.raw" STATUS SUMMARY 2>/dev/null) \
       && status=$(jq -r .STATUS <<<"$hand") && [[ "$status" =~ ^(done|blocked|needs-operator)$ ]]; then
      summary=$(jq -r .SUMMARY <<<"$hand"); body=$(jq -r .body <<<"$hand")
      printf '%s\n' "$status" > "$out/handoff.status"
      printf '%s\n' "$summary" > "$out/handoff.summary"
      printf '%s\n' "$body" > "$out/handoff.body"
      [ "$kind" != ok ] || detail="ok"
    elif [ "$kind" = ok ]; then
      kind=other; detail="final message lacks valid STATUS/SUMMARY labels"
    fi
  fi
  command rm -f "$out/handoff.raw"
  if [ "$kind" = ok ]; then ok=true; fi

  model_meta_write "$out" "$ok" "$kind" "$cost" "$tin" "$tout" "$lat" "$detail"
  model_meta_set "$out" session_id "$(jq '.session_id // null' <<<"${res:-{\}}")"
  model_meta_set "$out" num_turns "$(jq '.num_turns // null' <<<"${res:-{\}}")"
  model_meta_set "$out" model_resolved "$(jq '(.modelUsage // {} | keys | first) // null' <<<"${res:-{\}}")"
  model_meta_set "$out" base "$(jq -n --arg b "$base" '$b')"
  model_meta_set "$out" bundle "$bundle"
  [ "$ok" = true ]
}
