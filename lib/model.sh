#!/usr/bin/env bash
# lib/model.sh -- the only door to a model. Loads the adapter, checks its
# capability, opens a ledger row, invokes, and always finishes the row.

# model_fn ADAPTER FN -- an adapter's function name ("anthropic-api" -> anthropic_api_FN).
model_fn() { printf '%s_%s\n' "${1//-/_}" "$2"; }

_model_load() {
  local adapter="$1" model="$2" cap="$3" f
  [ -n "$model" ] || die "model not set (no defaults; set it in the suite or config)"
  f="${IGOR_ROOT:-$(igor_root)}/lib/adapters/model/$adapter.sh"
  [ -f "$f" ] || die "unknown model adapter: $adapter"
  # shellcheck disable=SC1090
  source "$f"
  if [[ " $("$(model_fn "$adapter" capabilities)") " != *" $cap "* ]]; then
    log "adapter $adapter has no '$cap' capability"
    return 2
  fi
}

# _model_invoke ROLE REF ADAPTER MODEL EFFORT OUT FN ARGS...
_model_invoke() {
  local role="$1" ref="$2" adapter="$3" model="$4" effort="$5" out="$6" fn="$7" id rc=0
  shift 7
  local timeout_s="${IGOR_CALL_TIMEOUT_S:-300}"
  [[ "$timeout_s" =~ ^[0-9]+$ ]] || die "IGOR_CALL_TIMEOUT_S must be whole seconds, got '$timeout_s'"
  mkdir -p "$out"
  command rm -f "$out/meta.json" "$out/result.txt"
  # Fail closed: no ledger row, no model call.
  id=$(ledger_start "$adapter" "$model" "$effort" "$role" "$ref" "$timeout_s") \
    || die "ledger_start failed; refusing model call"
  [[ "$id" =~ ^[0-9]+$ ]] || die "ledger_start returned no id; refusing model call"
  "$fn" "$@" || rc=$?
  if [ ! -s "$out/meta.json" ]; then
    model_meta_write "$out" false other null null null 0 "adapter $adapter wrote no meta (rc=$rc)"
    [ "$rc" -eq 0 ] && rc=1
  fi
  ledger_finish "$id" "$out/meta.json"
  return "$rc"
}

# model_call ROLE REF ADAPTER MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
model_call() {
  _model_load "$3" "$4" call || return $?
  _model_invoke "$1" "$2" "$3" "$4" "$5" "$8" "$(model_fn "$3" call)" "$4" "$5" "$6" "$7" "$8"
}

# model_judge ROLE REF ADAPTER MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR
model_judge() {
  _model_load "$3" "$4" judge || return $?
  _model_invoke "$1" "$2" "$3" "$4" "$5" "$8" "$(model_fn "$3" judge)" "$4" "$5" "$6" "$7" "$8"
}

# model_turn ROLE REF ADAPTER MODEL EFFORT SYSTEM_FILE PACKET_FILE WORKDIR OUT_DIR
# An agentic turn in the sandbox; OUT_DIR gets meta.json, result.txt, events.jsonl,
# handoff.*, and result.bundle (a private copy; import it with git_bundle_import).
# A turn runs far longer than a single call, so it has its own timeout default.
model_turn() {
  local IGOR_CALL_TIMEOUT_S="${IGOR_TURN_TIMEOUT_S:-1800}"
  _model_load "$3" "$4" turn || return $?
  _model_invoke "$1" "$2" "$3" "$4" "$5" "$9" "$(model_fn "$3" turn)" "$4" "$5" "$6" "$7" "$8" "$9"
}

# engineer_packet MIRROR BASE TITLE BODY HANDOFF FEEDBACK -- the engineer's
# packet, stable content first: repo guidance read from the harness's mirror at
# BASE, the ticket (TITLE may be empty), the previous session's handoff, then
# operator feedback. The exam and the spine both build theirs with this one
# function, so what the exam signs off is what production sends.
engineer_packet() {
  local m="$1" base="$2" title="$3" body="$4" handoff="$5" fb="$6" g
  for g in AGENTS.md IGOR.md; do
    if _git -C "$m" cat-file -e "$base:$g" 2>/dev/null; then
      printf '## Repository guidance (%s)\n\n' "$g"
      _git -C "$m" show "$base:$g" | head -c 20000
      printf '\n\n'
    fi
  done
  printf '## Ticket\n\n'
  [ -z "$title" ] || printf '# %s\n\n' "$title"
  printf '%s\n' "$body"
  if [ -n "$handoff" ]; then
    printf '\n## Handoff from your previous session\n\nAny earlier work is committed in /work; continue from it.\n\n%s\n' "$handoff"
  fi
  if [ -n "$fb" ]; then
    printf '\n## Operator feedback\n\n%s\n' "$fb"
  fi
}
