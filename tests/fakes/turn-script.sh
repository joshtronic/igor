#!/usr/bin/env bash
# Stands in for what the container does during an agentic turn (fake podman
# runs it for FAKE_PODMAN_TURN_SCRIPT). Env from fake podman: FAKE_OUT (the /out
# mount), FAKE_WORK (the /work mount). Knobs (all FAKE_PODMAN_*):
#   TURN_EVENTS   file written to stdout (claude's stream-json goes to the container's stdout)
#   TURN_FORGE    file copied to /out/events.jsonl (a hostile agent forging its own stream)
#   TURN_ERRFILE  file copied to /out/stderr.txt (agent-written, must never be trusted)
#   TURN_COMMIT   1: commit hello.txt in /work and bundle BASE..HEAD to /out/result.bundle
#   TURN_BIGERR   1: write 300KB to stderr first; the marker /out/.fullwrite is only
#                 written if every write succeeded (no SIGPIPE from a capped reader)
#   TURN_PLANT    a path: events.jsonl and result.bundle become symlinks to it (hostile agent)
#   TURN_BASEFAKE 1: write a bogus /out/.base
set -e
[ -n "${FAKE_OUT:-}" ] || exit 0
base=$(git -C "$FAKE_WORK" rev-parse HEAD)
if [ -n "${FAKE_PODMAN_TURN_PLANT:-}" ]; then
  ln -sf "$FAKE_PODMAN_TURN_PLANT" "$FAKE_OUT/events.jsonl"
  ln -sf "$FAKE_PODMAN_TURN_PLANT" "$FAKE_OUT/result.bundle"
  exit 0
fi
[ -z "${FAKE_PODMAN_TURN_FORGE:-}" ] || cp "$FAKE_PODMAN_TURN_FORGE" "$FAKE_OUT/events.jsonl"
[ -z "${FAKE_PODMAN_TURN_ERRFILE:-}" ] || cp "$FAKE_PODMAN_TURN_ERRFILE" "$FAKE_OUT/stderr.txt"
[ "${FAKE_PODMAN_TURN_BIGERR:-}" != 1 ] || head -c 300000 /dev/zero | tr '\0' x >&2
[ -z "${FAKE_PODMAN_TURN_EVENTS:-}" ] || cat "$FAKE_PODMAN_TURN_EVENTS"
echo done > "$FAKE_OUT/.fullwrite"
[ -z "${FAKE_PODMAN_TURN_BASEFAKE:-}" ] || echo 0000000000000000000000000000000000000000 > "$FAKE_OUT/.base"
if [ "${FAKE_PODMAN_TURN_COMMIT:-}" = 1 ]; then
  echo hi > "$FAKE_WORK/hello.txt"
  git -C "$FAKE_WORK" add hello.txt
  git -C "$FAKE_WORK" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm "feat: hello"
  git -C "$FAKE_WORK" bundle create "$FAKE_OUT/result.bundle" "$base..HEAD" >/dev/null 2>&1
fi
