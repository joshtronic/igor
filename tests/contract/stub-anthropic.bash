# Contract hooks for the anthropic adapter (drives tests/fakes/claude).
export IGOR_CLAUDE_VERSION=2.1.326
export FAKE_CLAUDE_LOG="$BATS_TEST_TMPDIR/claude.log"
export IGOR_CHILD_ENV_PASS="FAKE_CLAUDE_OUT FAKE_CLAUDE_RC FAKE_CLAUDE_LOG FAKE_CLAUDE_VERSION FAKE_CLAUDE_STDERR"
contract_stub_ok()   { export FAKE_CLAUDE_OUT="$IGOR_ROOT/tests/fixtures/claude/judge_ok.json"; unset FAKE_CLAUDE_RC; }
contract_stub_fail() { export FAKE_CLAUDE_OUT="$IGOR_ROOT/tests/fixtures/claude/limit.json" FAKE_CLAUDE_RC=1; }
contract_spawns_child() { return 0; }
contract_child_env() { grep '^ENV:' "$FAKE_CLAUDE_LOG"; }
