# Shared bats helpers. Load with: load helpers   (or ../helpers from subdirs)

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
