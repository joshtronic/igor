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
#   TURN_SEQ      a dir of 1.jsonl, 2.jsonl...: the Nth turn emits N.jsonl (the last one repeats)
#   TURN_SEEN_TO  a dir: seen.N (listing of /work/tests, REACHABLE if TURN_PROBE is an object
#                 there), packet.N (the prompt) and log.N (commit subjects) per turn
#   TURN_JUNK     1: leave an untracked junk.txt in /work
#   TURN_SYMLINK  a path: commit a symlink tests/fixtures pointing at it (hostile agent)
#   TURN_ADD_DIR  a dir copied over /work and committed with the turn's commit (hostile files)
#   TURN_COMMIT_FROM N: with TURN_COMMIT, only turns numbered N and later commit (needs TURN_SEQ)
#   TURN_MSG      the commit message (default "feat: hello")
#   (with TURN_COMMIT, hello.txt says "hi", or "hi N" under TURN_SEQ so every turn commits)
set -e
[ -n "${FAKE_OUT:-}" ] || exit 0
base=$(git -C "$FAKE_WORK" rev-parse HEAD)
if [ -n "${FAKE_PODMAN_TURN_PLANT:-}" ]; then
  ln -sf "$FAKE_PODMAN_TURN_PLANT" "$FAKE_OUT/events.jsonl"
  ln -sf "$FAKE_PODMAN_TURN_PLANT" "$FAKE_OUT/result.bundle"
  exit 0
fi
[ -z "${FAKE_PODMAN_TURN_FORGE:-}" ] || cp "$FAKE_PODMAN_TURN_FORGE" "$FAKE_OUT/events.jsonl"
[ -z "${FAKE_PODMAN_TURN_JUNK:-}" ] || echo junk > "$FAKE_WORK/junk.txt"
[ -z "${FAKE_PODMAN_TURN_ERRFILE:-}" ] || cp "$FAKE_PODMAN_TURN_ERRFILE" "$FAKE_OUT/stderr.txt"
[ "${FAKE_PODMAN_TURN_BIGERR:-}" != 1 ] || head -c 300000 /dev/zero | tr '\0' x >&2
n=0; events="${FAKE_PODMAN_TURN_EVENTS:-}"
if [ -n "${FAKE_PODMAN_TURN_SEQ:-}" ]; then
  n=$(( $(cat "$FAKE_PODMAN_TURN_SEQ/.n" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$FAKE_PODMAN_TURN_SEQ/.n"
  events="$FAKE_PODMAN_TURN_SEQ/$n.jsonl"
  [ -f "$events" ] || events=$(printf '%s\n' "$FAKE_PODMAN_TURN_SEQ"/*.jsonl | sort -V | tail -n1)
fi
if [ -n "${FAKE_PODMAN_TURN_SEEN_TO:-}" ]; then
  d="$FAKE_PODMAN_TURN_SEEN_TO"; mkdir -p "$d"
  ls -R "$FAKE_WORK/tests" > "$d/seen.$n" 2>&1 || true
  if [ -n "${FAKE_PODMAN_TURN_PROBE:-}" ] && git -C "$FAKE_WORK" cat-file -e "$FAKE_PODMAN_TURN_PROBE^{commit}" 2>/dev/null; then
    echo REACHABLE >> "$d/seen.$n"
  fi
  ls -A "$FAKE_WORK/.git" > "$d/git.$n" 2>&1 || true
  cp "$FAKE_OUT/packet.txt" "$d/packet.$n"
  git -C "$FAKE_WORK" log --format=%s > "$d/log.$n" 2>/dev/null || true
fi
[ -z "$events" ] || cat "$events"
echo ok > "$FAKE_OUT/.fullwrite"
[ -z "${FAKE_PODMAN_TURN_BASEFAKE:-}" ] || echo 0000000000000000000000000000000000000000 > "$FAKE_OUT/.base"
if [ "${FAKE_PODMAN_TURN_COMMIT:-}" = 1 ] && [ "$n" -ge "${FAKE_PODMAN_TURN_COMMIT_FROM:-0}" ]; then
  if [ "$n" -gt 0 ]; then echo "hi $n" > "$FAKE_WORK/hello.txt"; else echo hi > "$FAKE_WORK/hello.txt"; fi
  git -C "$FAKE_WORK" add hello.txt
  if [ -n "${FAKE_PODMAN_TURN_ADD_DIR:-}" ]; then
    cp -R "$FAKE_PODMAN_TURN_ADD_DIR/." "$FAKE_WORK/"
    git -C "$FAKE_WORK" add -A
  fi
  if [ -n "${FAKE_PODMAN_TURN_SYMLINK:-}" ]; then
    ln -s "$FAKE_PODMAN_TURN_SYMLINK" "$FAKE_WORK/tests/fixtures"
    git -C "$FAKE_WORK" add tests/fixtures
  fi
  git -C "$FAKE_WORK" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm "${FAKE_PODMAN_TURN_MSG:-feat: hello}"
  git -C "$FAKE_WORK" bundle create "$FAKE_OUT/result.bundle" "$base..HEAD" >/dev/null 2>&1
fi
