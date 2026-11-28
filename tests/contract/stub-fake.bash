# Contract hooks for the fake adapter.
contract_stub_ok()   { unset FAKE_FAIL; }
contract_stub_fail() { export FAKE_FAIL=other; }
contract_spawns_child() { return 1; }
