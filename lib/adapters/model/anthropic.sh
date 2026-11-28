#!/usr/bin/env bash
# lib/adapters/model/anthropic.sh -- Claude via headless `claude -p`.
#
# Bills the scientist's subscription: ANTHROPIC_API_KEY is stripped from the
# child (an inherited key silently flips billing to the metered API), and
# --bare is never used (it ignores the subscription login). Each call runs
# in a throwaway cwd with an isolated CLAUDE_CONFIG_DIR, so no personal
# plugins, hooks, skills, memory or MCP servers load. The CLI version is
# pinned (IGOR_CLAUDE_VERSION); a mismatch refuses to run.
#
# Config: IGOR_CLAUDE_VERSION (required), IGOR_CLAUDE_BIN (default claude),
# IGOR_CLAUDE_TOKEN_FILE (long-lived `claude setup-token` token, optional),
# IGOR_CALL_TIMEOUT_S (default 300).

anthropic_capabilities() { echo "call judge effort cost tokens"; }

anthropic_version() { "${IGOR_CLAUDE_BIN:-claude}" --version 2>/dev/null | awk 'NR==1{print $1}'; }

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
  ver=$(anthropic_version)
  if [ -z "${IGOR_CLAUDE_VERSION:-}" ] || [ "$ver" != "$IGOR_CLAUDE_VERSION" ]; then
    model_meta_write "$out" false other null null null 0 \
      "claude version ${ver:-missing} != pinned ${IGOR_CLAUDE_VERSION:-unset}"
    return 1
  fi
  local -a args=(-p --model "$model" --system-prompt "$system" --tools ""
                 --strict-mcp-config --no-session-persistence --output-format json)
  [ "$effort" != "-" ] && args+=(--effort "$effort")
  local -a envs=("CLAUDE_CONFIG_DIR=$IGOR_STATE_DIR/claude-config" "DISABLE_AUTOUPDATER=1")
  if [ -n "${IGOR_CLAUDE_TOKEN_FILE:-}" ]; then
    if [ ! -r "$IGOR_CLAUDE_TOKEN_FILE" ]; then
      model_meta_write "$out" false auth null null null 0 "token file unreadable: $IGOR_CLAUDE_TOKEN_FILE"
      return 1
    fi
    envs+=("CLAUDE_CODE_OAUTH_TOKEN=$(head -n1 "$IGOR_CLAUDE_TOKEN_FILE")")
  fi
  mkdir -p "$IGOR_STATE_DIR/claude-config"
  scratch=$(mktemp -d)
  envelope=$(cd "$scratch" && env -u ANTHROPIC_API_KEY "${envs[@]}" \
      timeout "${IGOR_CALL_TIMEOUT_S:-300}" "$bin" "${args[@]}" < "$user" 2>"$scratch/stderr") || rc=$?
  lat=$(( $(now_ms) - start ))
  if ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"$envelope"; then
    model_meta_write "$out" false other null null null "$lat" \
      "non-JSON output (rc=$rc): $(head -c 200 <<<"$envelope") $(head -c 200 "$scratch/stderr")"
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
    "$(jq '.usage.input_tokens // null' <<<"$envelope")" \
    "$(jq '.usage.output_tokens // null' <<<"$envelope")" \
    "$lat" "ok"
}

# anthropic_call MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
anthropic_call() { _anthropic_run "$1" "$2" "$(cat "$3")" "$4" "$5"; }

# anthropic_judge MODEL QUESTION_FILE STATE_FILE OUT_DIR -- typed decision,
# emulated with label lines (CHOICE / CONFIDENCE).
anthropic_judge() {
  local model="$1" question="$2" state="$3" out="$4" system choices choice conf
  choices=$(jq -r '.criteria | keys_unsorted | join(" ")' "$question")
  system=$(jq -r --arg list "${choices// /, }" '
    "You are a precise classifier.\n\n" + .instructions + "\n\nChoices:\n"
    + ([.criteria | to_entries[] | "- " + .key + ": " + .value] | join("\n"))
    + "\n\nThe input is JSON. Reply with exactly two lines and nothing else:\n"
    + "CHOICE: <one of: " + $list + ">\nCONFIDENCE: <a number from 0 to 1>"' "$question")
  _anthropic_run "$model" - "$system" "$state" "$out" || return 1
  # shellcheck disable=SC2086
  if ! choice=$(labels_choice "$out/result.txt" CHOICE $choices 2>/dev/null); then
    local reply; reply=$(head -c 200 "$out/result.txt")
    model_meta_write "$out" false other null null null \
      "$(jq '.latency_ms' "$out/meta.json")" "unparseable judge reply: $reply"
    return 1
  fi
  conf=$(labels_parse "$out/result.txt" CHOICE | jq -r '.CONFIDENCE // empty')
  [[ "$conf" =~ ^(0(\.[0-9]+)?|1(\.0+)?)$ ]] || conf=null
  printf '%s\n' "$choice" > "$out/result.txt"
  jq --argjson c "$conf" '.confidence = $c' "$out/meta.json" > "$out/meta.json.tmp" \
    && command mv -f "$out/meta.json.tmp" "$out/meta.json"
}
