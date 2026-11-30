#!/usr/bin/env bash
# lib/adapters/sandbox/podman.sh -- run agent commands in a rootless Podman
# container that can touch nothing on the host except /work and /out, and
# can reach the network only through the default-deny igor-egress proxy.
#
# The agent may be prompt-injected, so: no home, ssh agent, DB or sockets;
# all capabilities dropped; read-only root fs; the one credential
# (CLAUDE_CODE_OAUTH_TOKEN, --claude only) arrives as a Podman secret, never
# argv or -e. ANTHROPIC_API_KEY is never forwarded: podman gets an
# allowlisted environment and no -e carries a value from the caller.
#
# /out and /work are HOSTILE after a run: the agent can leave symlinks,
# fifos or oversized files in them. Nothing here writes into them from the
# host after the container ran (the exit status goes to the sibling file
# OUT_DIR.exit), and consumers must read them with no-follow semantics.
#
# Config: IGOR_CLAUDE_VERSION (pinned CLI under ~/.local/share/claude/versions),
# IGOR_CLAUDE_TOKEN_FILE, IGOR_STATE_DIR, IGOR_SANDBOX_KILL_AFTER_S (default 10).

_SANDBOX_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/containers"
_SANDBOX_NET=igor-agents
_SANDBOX_PROXY=igor-egress
# Fixed addressing, no network DNS: the internal network gives agents no
# resolver at all, and the proxy resolves upstream names itself.
_SANDBOX_SUBNET=10.250.77.0/24
_SANDBOX_PROXY_IP=10.250.77.2
_SANDBOX_ENV_ALLOW="PATH HOME USER LOGNAME LANG LC_ALL TMPDIR XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS XDG_DATA_HOME XDG_CONFIG_HOME CONTAINERS_CONF CONTAINERS_STORAGE_CONF"

# _sandbox_podman ARGS... -- podman with only allowlisted variables (no API keys).
_sandbox_podman() {
  (
    local allow=" $_SANDBOX_ENV_ALLOW " v
    for v in $(compgen -e); do
      [[ "$allow" == *" $v "* || "$v" == FAKE_PODMAN_* ]] || unset "$v" 2>/dev/null || true
    done
    exec podman "$@" 3>&- 9>&-
  )
}

# _sandbox_build FILE NAME -- build the image if missing; print its tag.
_sandbox_build() {
  local file="$1" name="$2" tag
  tag="localhost/$name:$(sha256_hex < "$file" | cut -c1-12)"
  if ! _sandbox_podman image exists "$tag" >/dev/null 2>&1; then
    _sandbox_podman build -q -t "$tag" -f "$file" "$_SANDBOX_DIR" >&2 || return 1
  fi
  printf '%s\n' "$tag"
}

sandbox_image() { _sandbox_build "$_SANDBOX_DIR/agent.Containerfile" igor-agent; }

# sandbox_secret_sync -- (re)create the token secret from the token file, via stdin.
sandbox_secret_sync() {
  local f="${IGOR_CLAUDE_TOKEN_FILE:-}"
  [ -r "$f" ] || { log "sandbox: token file unreadable: ${f:-unset}"; return 1; }
  head -n1 "$f" | _sandbox_podman secret create --replace igor-claude-token - >/dev/null
}

# _sandbox_host_ok HOST -- a real multi-label DNS name with an alphabetic TLD;
# no IP literals, single labels, or names that resolve inside the host/LAN.
_sandbox_host_ok() {
  local h="${1,,}" label='[a-z0-9]([a-z0-9-]*[a-z0-9])?'
  [[ "$h" =~ ^($label\.)+[a-z]{2,}$ ]] || return 1
  case "$h" in
    localhost|*.localhost|*.internal|*.local|*.lan|*.localdomain|*.home.arpa|localdomain) return 1 ;;
  esac
  return 0
}

# _sandbox_net_ok -- igor-agents is internal, has no DNS, and has our subnet.
_sandbox_net_ok() {
  local got
  got=$(_sandbox_podman network inspect --format '{{.Internal}} {{.DNSEnabled}} {{range .Subnets}}{{.Subnet}}{{end}}' "$_SANDBOX_NET" 2>/dev/null) || return 1
  [ "$got" = "true false $_SANDBOX_SUBNET" ]
}

# _sandbox_reap_stale -- remove igor-run-* containers whose harness pid is gone.
_sandbox_reap_stale() {
  local n pid
  while IFS= read -r n; do
    [[ "$n" =~ ^igor-run-([0-9]+)- ]] || continue
    pid="${BASH_REMATCH[1]}"
    kill -0 "$pid" 2>/dev/null || _sandbox_podman rm -f --time 0 "$n" >/dev/null 2>&1 || true
  done < <(_sandbox_podman ps -a --filter name=igor-run- --format '{{.Names}}' 2>/dev/null)
}

# sandbox_egress_up [HOSTS...] -- ensure the internal network and the proxy
# container; the filter always allows api.anthropic.com. Idempotent: the
# proxy is recreated only when the filter or image changed.
sandbox_egress_up() {
  local dir="${IGOR_STATE_DIR:?}/egress" h hosts want have tag rebuilt=0
  [[ "$dir" = /* ]] || dir="$PWD/$dir"
  for h in "$@"; do _sandbox_host_ok "$h" || { log "sandbox: refusing egress host: '$h'"; return 1; }; done
  mkdir -p "$dir"
  hosts=$(printf '%s\n' api.anthropic.com "$@" | tr '[:upper:]' '[:lower:]' | LC_ALL=C sort -u)
  while IFS= read -r h; do
    printf '^%s$\n' "${h//./\\.}"
  done <<<"$hosts" > "$dir/filter.new"
  mv "$dir/filter.new" "$dir/filter"
  chmod 644 "$dir/filter"
  tag=$(_sandbox_build "$_SANDBOX_DIR/egress.Containerfile" igor-egress) || return 1
  want="v5-$(sha256_hex < "$dir/filter" | cut -c1-12)-${tag##*:}"
  if _sandbox_podman network exists "$_SANDBOX_NET" >/dev/null 2>&1 && ! _sandbox_net_ok; then
    # Wrong shape (not internal, DNS on, other subnet): rebuild it and the proxy.
    log "sandbox: $_SANDBOX_NET has the wrong shape; recreating"
    _sandbox_reap_stale
    _sandbox_podman rm -f --time 0 "$_SANDBOX_PROXY" >/dev/null 2>&1 || true
    _sandbox_podman network rm "$_SANDBOX_NET" >/dev/null 2>&1 || true
    rebuilt=1
  fi
  if [ "$rebuilt" = 1 ] || ! _sandbox_podman network exists "$_SANDBOX_NET" >/dev/null 2>&1; then
    _sandbox_podman network create --internal --disable-dns --subnet "$_SANDBOX_SUBNET" "$_SANDBOX_NET" >/dev/null || return 1
  fi
  _sandbox_reap_stale
  have=""
  if _sandbox_podman container exists "$_SANDBOX_PROXY" >/dev/null 2>&1; then
    have=$(_sandbox_podman inspect --format '{{index .Config.Labels "igor.egress"}}' "$_SANDBOX_PROXY" 2>/dev/null || true)
    [ "$have" = "$want" ] || { _sandbox_podman rm -f --time 0 "$_SANDBOX_PROXY" >/dev/null 2>&1 || true; }
  fi
  if [ "$have" != "$want" ]; then
    # The internal network's resolver cannot recurse, so the proxy (and only
    # the proxy) uses the host's upstream resolver directly.
    local dns="${IGOR_EGRESS_DNS:-}"
    [ -n "$dns" ] || dns=$(awk '$1=="nameserver"{print $2; exit}' /etc/resolv.conf 2>/dev/null)
    [ -n "$dns" ] || dns=1.1.1.1
    _sandbox_podman run -d --name "$_SANDBOX_PROXY" --restart=unless-stopped \
      --label "igor.egress=$want" --dns "$dns" \
      --network podman --network "$_SANDBOX_NET:ip=$_SANDBOX_PROXY_IP" \
      --cap-drop=all --security-opt=no-new-privileges --read-only --user 65534:65534 \
      --tmpfs /run/tinyproxy -v "$dir:/etc/tinyproxy/igor:ro" "$tag" >/dev/null || return 1
  elif [ "$(_sandbox_podman inspect --format '{{.State.Running}}' "$_SANDBOX_PROXY" 2>/dev/null)" != true ]; then
    _sandbox_podman start "$_SANDBOX_PROXY" >/dev/null || return 1
  fi
}

# sandbox_egress_denied [SINCE] -- hosts the proxy refused (one per line, unique).
sandbox_egress_denied() {
  local -a a=()
  [ -n "${1:-}" ] && a=(--since "$1")
  _sandbox_podman logs "${a[@]}" "$_SANDBOX_PROXY" 2>&1 \
    | sed -n 's/.*[Pp]roxying refused on filtered domain "\([^"]*\)".*/\1/p' | sort -u
}

# _sandbox_ro_ok WORK HOST:CONTAINER -- validate one --ro mount.
_sandbox_ro_ok() {
  local work="${1%/}" spec="$2" h c cur rel comp
  local -a comps
  h="${spec%%:*}"; c="${spec#*:}"
  [[ "$spec" == *:* && "$h" = /* && "$c" = /work/* ]] || { log "sandbox: bad --ro '$spec'"; return 1; }
  [[ "/$h/" != *"/../"* && "/$c/" != *"/../"* && "$h" != *:* && "$c" != *:* ]] || { log "sandbox: bad --ro '$spec'"; return 1; }
  [[ "$h" == "$work"/* ]] || { log "sandbox: --ro host path is outside the work dir: $h"; return 1; }
  rel="${h#"$work"/}"
  cur="$work"
  IFS=/ read -ra comps <<<"$rel"
  for comp in "${comps[@]}"; do
    cur="$cur/$comp"
    [ ! -L "$cur" ] || { log "sandbox: --ro path goes through a symlink: $cur"; return 1; }
  done
  [ -e "$h" ] || { log "sandbox: --ro host path missing: $h"; return 1; }
}

# sandbox_run WORKDIR TIMEOUT_S OUT_DIR [--claude] [--ro HOST:CONTAINER]... -- CMD...
# --ro bind-mounts a path under WORKDIR read-only over the same place under /work
# (HOST absolute, inside WORKDIR, no .., no symlink on the way; CONTAINER under
# /work, no ..), so the agent's code cannot rewrite it while it runs.
# Returns CMD's exit status (124 on timeout, 137 if killed early, e.g. OOM) and
# records it in the harness-owned sibling file OUT_DIR.exit (never inside /out).
sandbox_run() {
  local work="$1" tmo="$2" out="$3"; shift 3
  local claude=0 rospec
  local -a romounts=()
  while :; do
    case "${1:-}" in
      --claude) claude=1; shift ;;
      --ro) [ $# -ge 2 ] || { log "sandbox: --ro needs HOST:CONTAINER"; return 1; }; romounts+=("$2"); shift 2 ;;
      *) break ;;
    esac
  done
  [ "${1:-}" = -- ] && shift
  [[ "$work" = /* ]] || work="$PWD/$work"
  [[ "$out" = /* ]] || out="$PWD/$out"
  while [ "${out%/}" != "$out" ] && [ "$out" != / ]; do out="${out%/}"; done
  mkdir -p "$out"
  local -a roargs=()
  for rospec in ${romounts[@]+"${romounts[@]}"}; do
    _sandbox_ro_ok "$work" "$rospec" || return 1
    roargs+=(-v "${rospec}:ro,Z")
  done
  local image name rc=0 home_tmpfs=/home/agent:rw,mode=1777 secret=igor-claude-token,type=env,target=CLAUDE_CODE_OAUTH_TOKEN
  _sandbox_net_ok || { log "sandbox: refusing to run: $_SANDBOX_NET is missing or not internal/no-DNS (run sandbox_egress_up)"; return 1; }
  [ "$(_sandbox_podman inspect --format '{{.State.Running}}' "$_SANDBOX_PROXY" 2>/dev/null)" = true ] \
    || { log "sandbox: refusing to run: $_SANDBOX_PROXY is not running (run sandbox_egress_up)"; return 1; }
  image=$(sandbox_image) || return 1
  name="igor-run-$$-$RANDOM"
  local -a a=(run --rm --name "$name"
    --cap-drop=all --security-opt=no-new-privileges --pids-limit=512 --memory=4g --memory-swap=4g
    --read-only --tmpfs /tmp --tmpfs "$home_tmpfs"
    -v "$work:/work:Z" ${roargs[@]+"${roargs[@]}"} -v "$out:/out:Z" -w /work
    --network="$_SANDBOX_NET" --userns=keep-id
    --add-host "$_SANDBOX_PROXY:$_SANDBOX_PROXY_IP" -e HOME=/home/agent
    -e "HTTPS_PROXY=http://$_SANDBOX_PROXY:8888" -e "https_proxy=http://$_SANDBOX_PROXY:8888"
    -e CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1)
  if [ "$claude" = 1 ]; then
    local bin="$HOME/.local/share/claude/versions/${IGOR_CLAUDE_VERSION:?IGOR_CLAUDE_VERSION unset}"
    [ -f "$bin" ] || { log "sandbox: pinned claude missing: $bin"; return 1; }
    a+=(-v "$bin:/usr/local/bin/claude:ro"
        --secret "$secret"
        -e CLAUDE_CONFIG_DIR=/home/agent/.claude -e DISABLE_AUTOUPDATER=1)
  fi
  a+=("$image" "$@")
  local kill_after="${IGOR_SANDBOX_KILL_AFTER_S:-10}" old_traps start=$SECONDS cpid
  old_traps=$(trap -p INT TERM HUP)
  _SANDBOX_NAME=$name
  _SANDBOX_OLD_TRAPS=$old_traps
  trap '_sandbox_abort INT' INT
  trap '_sandbox_abort TERM' TERM
  trap '_sandbox_abort HUP' HUP
  (
    local allow=" $_SANDBOX_ENV_ALLOW " v
    for v in $(compgen -e); do
      [[ "$allow" == *" $v "* || "$v" == FAKE_PODMAN_* ]] || unset "$v" 2>/dev/null || true
    done
    exec timeout --kill-after="$kill_after" "$tmo" podman "${a[@]}" 3>&- 9>&-
  ) &
  cpid=$!
  _SANDBOX_CPID=$cpid
  wait "$cpid" || rc=$?
  trap - INT TERM HUP
  [ -z "$old_traps" ] || eval "$old_traps"
  if [ "$rc" = 124 ] || { [ "$rc" = 137 ] && [ $((SECONDS - start)) -ge "$tmo" ]; }; then
    _sandbox_podman rm -f --time 0 "$name" >/dev/null 2>&1 || true
    rc=124
  elif [ "$rc" = 137 ]; then
    log "sandbox: container killed before the deadline (likely out of memory)"
    _sandbox_podman rm -f --time 0 "$name" >/dev/null 2>&1 || true
  elif [ "$rc" != 0 ]; then
    # Any abnormal client exit (e.g. 141 from a closed pipe) may leave the
    # container running under conmon with no timeout: remove it.
    _sandbox_podman rm -f --time 0 "$name" >/dev/null 2>&1 || true
  fi
  rm -f "$out.exit"
  printf '%s\n' "$rc" > "$out.exit"
  return "$rc"
}

# _sandbox_abort SIG -- the harness was signalled mid-run: stop the client,
# force-remove the container, then re-raise the signal on ourselves.
_sandbox_abort() {
  trap - INT TERM HUP
  [ -z "${_SANDBOX_CPID:-}" ] || kill -TERM "$_SANDBOX_CPID" 2>/dev/null || true
  _sandbox_podman rm -f --time 0 "$_SANDBOX_NAME" >/dev/null 2>&1 || true
  # Hand the signal back to the caller's own disposition: its handler runs,
  # or, if it ignored the signal, it survives (the run is still aborted).
  [ -z "${_SANDBOX_OLD_TRAPS:-}" ] || eval "$_SANDBOX_OLD_TRAPS"
  kill -"$1" "$BASHPID"
}
