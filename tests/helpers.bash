# Shared bats helpers. Load with: load helpers   (or ../helpers from subdirs)

# run --separate-stderr and friends need bats >= 1.5 (Debian 13 ships 1.11).
bats_require_minimum_version 1.5.0

igor_test_root() {
  local d="$BATS_TEST_DIRNAME"
  while [ "$d" != "/" ] && [ ! -x "$d/bin/igor" ]; do d="$(dirname "$d")"; done
  printf '%s\n' "$d"
}

IGOR_ROOT="$(igor_test_root)"
export IGOR_ROOT

# Fresh, isolated Igor environment per test.
setup_igor() {
  export HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME"
  export IGOR_STATE_DIR="$BATS_TEST_TMPDIR/state"
  export IGOR_CONFIG="$BATS_TEST_TMPDIR/igor.conf"
  export PATH="$IGOR_ROOT/tests/fakes:$PATH"
}

# fake_pinned_claude VERSION [PRINTED] -- the pinned CLI the sandbox mounts
# ($HOME/.local/share/claude/versions/VERSION): an executable that answers
# --version with PRINTED, or (when omitted) with $FAKE_CLAUDE_VERSION, else VERSION.
fake_pinned_claude() {
  local v="$1" f
  f="$HOME/.local/share/claude/versions/$v"
  mkdir -p "$HOME/.local/share/claude/versions"
  if [ -n "${2:-}" ]; then printf '#!/usr/bin/env bash\necho "%s (Claude Code)"\n' "$2" > "$f"
  else printf '#!/usr/bin/env bash\necho "${FAKE_CLAUDE_VERSION:-%s} (Claude Code)"\n' "$v" > "$f"; fi
  chmod 755 "$f"
}
