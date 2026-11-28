# Contract hooks for the jev adapter (drives tests/fakes/curl).
export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/jev"
export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
printf 'key-abc\n' > "$BATS_TEST_TMPDIR/jev-key"
export IGOR_JEV_KEY_FILE="$BATS_TEST_TMPDIR/jev-key"
contract_stub_ok()   { export FAKE_CURL_SEQ=200:ok.json; command rm -f "$FAKE_CURL_LOG.n"; }
contract_stub_fail() { export FAKE_CURL_SEQ=500:500.txt; command rm -f "$FAKE_CURL_LOG.n"; }
contract_spawns_child() { return 1; }
