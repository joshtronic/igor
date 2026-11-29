# Contract hooks for the openrouter-plain adapter (drives tests/fakes/curl).
export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/openrouter"
export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
printf 'sk-or-test\n' > "$BATS_TEST_TMPDIR/or-key"
export IGOR_OPENROUTER_KEY_FILE="$BATS_TEST_TMPDIR/or-key"
contract_stub_ok()   { export FAKE_CURL_SEQ=200:plain_ok.json; command rm -f "$FAKE_CURL_LOG.n"; }
contract_stub_fail() { export FAKE_CURL_SEQ=401:401.txt; command rm -f "$FAKE_CURL_LOG.n"; }
contract_spawns_child() { return 1; }
