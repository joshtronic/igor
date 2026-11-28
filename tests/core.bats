#!/usr/bin/env bats
load helpers

setup() { setup_igor; }

@test "unknown subcommand exits 2 with usage" {
  run "$IGOR_ROOT/bin/igor" nope
  [ "$status" -eq 2 ]
  [[ "$output" == *"usage: igor"* ]]
}

@test "config file values are loaded" {
  unset IGOR_STATE_DIR
  printf 'IGOR_STATE_DIR=%s\n' "/tmp/x-$$" > "$IGOR_CONFIG"
  source "$IGOR_ROOT/lib/core.sh"
  igor_load_config
  [ "$IGOR_STATE_DIR" = "/tmp/x-$$" ]
}

@test "state dir defaults under XDG state" {
  unset IGOR_STATE_DIR
  rm -f "$IGOR_CONFIG"
  source "$IGOR_ROOT/lib/core.sh"
  igor_load_config
  [ "$IGOR_STATE_DIR" = "$HOME/.local/state/igor" ]
}

@test "require_cmd names the missing command" {
  source "$IGOR_ROOT/lib/core.sh"
  run require_cmd jq definitely-not-a-cmd
  [ "$status" -eq 1 ]
  [[ "$output" == *"definitely-not-a-cmd"* ]]
}
