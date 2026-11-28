# Contract hooks for the anthropic-api adapter (drives tests/fakes/curl).
export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/anthropic-api"
export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
printf 'sk-ant-test\n' > "$BATS_TEST_TMPDIR/api-key"
export IGOR_ANTHROPIC_API_KEY_FILE="$BATS_TEST_TMPDIR/api-key"
contract_stub_ok()   { export FAKE_CURL_SEQ=200:judge_ok.json; command rm -f "$FAKE_CURL_LOG.n"; }
contract_stub_fail() { export FAKE_CURL_SEQ=401:401.txt; command rm -f "$FAKE_CURL_LOG.n"; }
contract_spawns_child() { return 1; }
