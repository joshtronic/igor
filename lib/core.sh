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
