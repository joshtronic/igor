#!/usr/bin/env bash
# lib/core.sh -- logging, config, and small shared helpers.
# Sourced by bin/igor and by tests. Defines functions only; no side effects.

log() { printf '[igor] %s\n' "$*" >&2; }

die() { log "$@"; exit 1; }

# require_cmd CMD... -- die naming the first command not on PATH.
require_cmd() {
  local c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || die "missing required command: $c"
  done
}

# igor_root -- repo root, resolved from this file's location.
igor_root() {
  (cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
}

# igor_load_config -- source $IGOR_CONFIG (KEY=value lines) when present,
# then apply defaults. The config holds paths and names, never secrets;
# secrets live in their own files and are read at the moment of use.
igor_load_config() {
  local cfg="${IGOR_CONFIG:-$HOME/.config/igor/igor.conf}"
  if [ -f "$cfg" ]; then
    # shellcheck disable=SC1090
    source "$cfg"
  fi
  export IGOR_CONFIG="$cfg"
  export IGOR_STATE_DIR="${IGOR_STATE_DIR:-$HOME/.local/state/igor}"
}

# claude_pinned_bin -- the pinned Claude CLI file: the very binary the sandbox
# mounts into agent containers, and so the one a version check must run.
claude_pinned_bin() {
  printf '%s/.local/share/claude/versions/%s\n' "$HOME" "${IGOR_CLAUDE_VERSION:?IGOR_CLAUDE_VERSION unset}"
}

# now_ms -- epoch milliseconds.
now_ms() {
  local s
  s=$(date +%s%N 2>/dev/null)
  [[ "$s" == *N ]] && s="$(date +%s)000000000"
  echo $(( s / 1000000 ))
}

# model_meta_set OUT_DIR KEY JSON -- set one field in OUT_DIR/meta.json.
model_meta_set() {
  jq --arg k "$2" --argjson v "$3" '.[$k] = $v' "$1/meta.json" > "$1/meta.json.tmp" \
    && command mv -f "$1/meta.json.tmp" "$1/meta.json"
}

# model_id_pinned MODEL -- 0 when MODEL is a full versioned id, not an alias
# like "haiku" or "sonnet" that silently changes meaning when models ship.
model_id_pinned() { [[ "$1" =~ [0-9] ]]; }

# model_meta_write OUT_DIR OK KIND COST IN_TOK OUT_TOK LATENCY_MS DETAIL [CONFIDENCE] [PROBS_JSON]
# Writes OUT_DIR/meta.json, the adapter contract's result record. Numeric
# fields take the string "null" when unknown.
model_meta_write() {
  local out="$1"
  jq -n --argjson ok "$2" --arg kind "$3" --argjson cost "$4" \
    --argjson in_tok "$5" --argjson out_tok "$6" --argjson lat "$7" \
    --arg detail "$8" --argjson conf "${9:-null}" --argjson probs "${10:-null}" \
    '{ok:$ok, kind:$kind, cost_usd:$cost, input_tokens:$in_tok, output_tokens:$out_tok,
      latency_ms:$lat, confidence:$conf, probabilities:$probs, detail:$detail}' \
    > "$out/meta.json"
}

# sha256_hex -- sha256 of stdin as hex (coreutils or BSD shasum).
sha256_hex() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1
  else shasum -a 256 | cut -d' ' -f1; fi
}
