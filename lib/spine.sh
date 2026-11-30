#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2016  # SP_* are read across lib/spine.sh; backticks are markdown
# lib/spine.sh -- the strict work loop. `igor tick` advances each project's
# items one stage per tick:
#
#   shaped -> tests_built -> pr_open -> you -> merged -> deployed -> verified -> done
#
# The You stage (the operator's approval) is never skipped: a merge happens
# only for a head SHA that has a row in the approvals table, written by
# `igor approve` (channel harness) or from the operator's own GitHub review
# on that exact SHA (channel github). The `igor/approval` commit status is
# only ever written by Igor, never read as a source of approval.
#
# Trust boundaries: /work and /out are hostile after any agent run, so the
# harness never runs git or reads files in them (work comes back as a bundle
# and is imported by lib/git.sh); the sandbox's egress hosts, TEST_CMD and the
# other commands come only from .igor/config on the default branch at the base
# commit, read from the harness's own mirror; model-written text (handoffs,
# feedback) travels through files and is never eval'd.
#
# Per-item facts that have no column (the ticket, merge sha, feedback, the
# last-seen review fingerprint, ...) live in item_events and are read back
# with _sp_ev_last. Each item has one status comment on its issue, marked
# `<!-- igor:status -->`, carrying a hidden `<!-- igor:state {...} -->`.
#
# Config: IGOR_LABEL (igor), IGOR_ENGINEER (adapter:model:effort),
# IGOR_ITEM_MAX_USD (5), IGOR_BRANCH_PREFIX (igor/), IGOR_TEST_TIMEOUT_S (1500).

_SP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SP_ENGINEER_DEFAULT="anthropic:claude-sonnet-5-5:medium"

# --- small helpers -----------------------------------------------------------

_sp_ev_last() { # ITEM KIND -- the newest event's detail, or empty
  db_query "SELECT detail FROM item_events WHERE item_id=$1 AND kind=$(db_quote "$2") ORDER BY id DESC LIMIT 1" \
    | jq -r '.[0].detail // empty'
}
_sp_ev_last_id() { # ITEM KIND -- the newest event's id, or 0
  db_query "SELECT COALESCE(MAX(id),0) AS n FROM item_events WHERE item_id=$1 AND kind=$(db_quote "$2")" | jq -r '.[0].n'
}
_sp_ev_count_since() { # ITEM KIND SINCE_ID
  db_query "SELECT count(*) AS n FROM item_events WHERE item_id=$1 AND kind=$(db_quote "$2") AND id>$3" | jq -r '.[0].n'
}

# _sp_cfg_get FILE KEY -- KEY's value from a .igor/config text file. The file
# is data: it is parsed, never sourced.
_sp_cfg_get() {
  awk -v k="$2" '
    { sub(/\r$/, "") }
    index($0, k "=") == 1 { v = substr($0, length(k) + 2);
      if (v ~ /^".*"$/ || v ~ /^'"'"'.*'"'"'$/) v = substr(v, 2, length(v) - 2); print v; exit }' "$1"
}

# _sp_cfg_load MIRROR REF -- read .igor/config at REF into SP_TEST_CMD,
# SP_DEPLOY_CMD, SP_LIVE_SHA_CMD, SP_VERIFY_CMD, SP_EGRESS. Fails when it is
# missing or has no TEST_CMD.
_sp_cfg_load() {
  local f
  f=$(mktemp) || return 1
  if ! _git -C "$1" show "$2:.igor/config" > "$f" 2>/dev/null; then command rm -f "$f"; return 1; fi
  SP_TEST_CMD=$(_sp_cfg_get "$f" TEST_CMD); SP_DEPLOY_CMD=$(_sp_cfg_get "$f" DEPLOY_CMD)
  SP_LIVE_SHA_CMD=$(_sp_cfg_get "$f" LIVE_SHA_CMD); SP_VERIFY_CMD=$(_sp_cfg_get "$f" VERIFY_CMD)
  SP_EGRESS=$(_sp_cfg_get "$f" EGRESS_HOSTS)
  command rm -f "$f"
  [ -n "$SP_TEST_CMD" ]
}

# --- the tick lock -------------------------------------------------------------

# spine_lock_try -- take $IGOR_STATE_DIR/tick.lock for the life of this process
# (flock where it exists; a pid-checked lock directory elsewhere, e.g. macOS).
spine_lock_try() {
  local f="${IGOR_STATE_DIR:?}/tick.lock" d pid
  mkdir -p "$IGOR_STATE_DIR"
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$f" || return 1
    flock -n 9
    return
  fi
  d="$f.d"
  if ! mkdir "$d" 2>/dev/null; then
    pid=$(cat "$d/pid" 2>/dev/null || true)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then return 1; fi
    command rm -rf "$d"
    mkdir "$d" 2>/dev/null || return 1
  fi
  echo "$BASHPID" > "$d/pid"
  # shellcheck disable=SC2064  # the path is fixed now on purpose
  trap "command rm -rf '$d'" EXIT
}

# --- the status comment ------------------------------------------------------------

_sp_status_body() { # ITEM
  local id="$1" it stage branch pr head note
  it=$(item_get "$id")
  stage=$(jq -r .stage <<<"$it"); branch=$(jq -r '.branch // empty' <<<"$it")
  pr=$(jq -r '.pr // empty' <<<"$it"); head=$(jq -r '.head_sha // empty' <<<"$it")
  note=$(_sp_ev_last "$id" note)
  printf '**Igor** is on this ticket. Stage: **%s**\n\n' "$stage"
  [ -z "$branch" ] || printf -- '- branch: `%s`\n' "$branch"
  [ -z "$pr" ] || printf -- '- pull request: #%s\n' "$pr"
  [ -z "$head" ] || printf -- '- head: `%s`\n' "$head"
  [ -z "$note" ] || printf '\n%s\n' "$note"
  printf '\n<!-- igor:state %s -->\n' "$(jq -nc --arg s "$stage" --arg b "$branch" --arg h "$head" --arg p "$pr" \
    '{stage:$s, branch:$b, head_sha:$h, pr:($p|if .=="" then null else tonumber end)}')"
}

# _sp_status ITEM -- upsert the status comment when its content changed.
_sp_status() {
  local id="$1" it repo issue f fp last
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); issue=$(jq -r .issue <<<"$it")
  f=$(mktemp) || return 1
  _sp_status_body "$id" > "$f"
  fp=$(sha256_hex < "$f")
  last=$(_sp_ev_last "$id" status_posted)
  if [ "$fp" != "$last" ]; then
    if ! forge_status_upsert "$repo" "$issue" "$f"; then command rm -f "$f"; return 1; fi
    item_event "$id" status_posted "$fp"
  fi
  command rm -f "$f"
}

# _sp_note ITEM TEXT -- the one line the status comment shows under the stage.
_sp_note() { item_event "$1" note "$2"; }

# _sp_to ITEM STAGE KIND DETAIL [NOTE] -- a transition: stage, event, status.
_sp_to() {
  local id="$1" stage="$2" kind="$3" detail="$4" note="${5:-}"
  item_set "$id" stage "$stage"
  item_event "$id" "$kind" "$detail"
  [ -z "$note" ] || _sp_note "$id" "$note"
  _sp_status "$id"
}

# _sp_park ITEM REASON
_sp_park() {
  log "item $1 parked: $2"
  _sp_to "$1" parked parked "$2" "Parked: $2"
}

# --- projects ---------------------------------------------------------------------

_sp_repo_ok() { [[ "$1" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; }

# _sp_project_add REPO YES -- check, record and reconcile one project.
_sp_project_add() {
  local repo="$1" def m rc=0
  _sp_repo_ok "$repo" || die "bad repo: $repo"
  forge_installation_has "$repo" || rc=$?
  [ "$rc" -ne 2 ] || die "could not ask GitHub whether $repo is in the installation"
  [ "$rc" -eq 0 ] || die "$repo is not in the App's installation"
  def=$(forge_default_branch "$repo") || die "cannot read $repo's default branch"
  m=$(git_mirror "$repo") || die "cannot mirror $repo"
  _sp_cfg_load "$m" "refs/remotes/origin/$def" || die "$repo has no .igor/config (with TEST_CMD) on $def"
  db_exec "INSERT INTO projects(repo,onboarded_at,default_branch) VALUES ($(db_quote "$repo"),strftime('%Y-%m-%dT%H:%M:%SZ','now'),$(db_quote "$def"))
    ON CONFLICT(repo) DO UPDATE SET default_branch=excluded.default_branch"
  log "project $repo added (default branch $def)"
}

cmd_project() {
  local sub="${1:-}"
  shift || true
  case "$sub" in
    add)
      [ -n "${1:-}" ] || die "usage: igor project add REPO [--yes]"
      _sp_project_add "$1" "${2:-}" ;;
    list)
      db_query "SELECT repo, default_branch, onboarded_at FROM projects ORDER BY repo" \
        | jq -r '.[] | "\(.repo)\t\(.default_branch)\t\(.onboarded_at)"' ;;
    *) die "usage: igor project add|list|reconcile REPO" ;;
  esac
}

# --- the tick ---------------------------------------------------------------------

# _sp_build ITEM -- shaped -> tests_built.
_sp_build() {
  local id="$1" cfg
  cfg="${IGOR_ENGINEER:-$SP_ENGINEER_DEFAULT}"
  if ! gate_require "$IGOR_ROOT/evals/engineer" "$cfg" 2>/dev/null; then
    _sp_park "$id" "the engineer prompt is not signed off for $cfg (run the exam and sign off), so Igor will not run a turn"
    return 0
  fi
  log "item $id: build stage is not implemented yet"
}

# _sp_item_step ITEM -- advance one item by one stage.
_sp_item_step() {
  local id="$1" stage
  _sp_status "$id" || return 1
  stage=$(item_get "$id" | jq -r .stage)
  case "$stage" in
    shaped) _sp_build "$id" ;;
    *) ;;
  esac
}

# _sp_claim REPO -- claim the lowest-numbered ready issue Igor has no item for.
_sp_claim() {
  local repo="$1" ready n title body id
  ready=$(forge_issues_ready "$repo" "${IGOR_LABEL:-igor}") || return 1
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    [ -z "$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND issue=$n" | jq -r '.[0].id // empty')" ] || continue
    title=$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .title' <<<"$ready")
    body=$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .body' <<<"$ready")
    id=$(item_claim "$repo" "$n" started)
    item_event "$id" ticket "$(jq -nc --arg t "$title" --arg b "$body" '{title:$t, body:$b}')"
    item_event "$id" claimed "$repo#$n"
    _sp_note "$id" "Claimed; next Igor builds it."
    _sp_status "$id" || return 1
    log "claimed $repo#$n"
    return 0
  done < <(jq -r 'sort_by(.number) | .[].number' <<<"$ready")
}

# _sp_project_tick REPO
_sp_project_tick() {
  local repo="$1" id building=0 stage rc=0
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    stage=$(item_get "$id" | jq -r .stage)
    case "$stage" in
      shaped|tests_built)
        # One item builds at a time; a second waits its turn.
        if [ "$building" -eq 1 ]; then continue; fi
        building=1 ;;
    esac
    _sp_item_step "$id" || rc=1
  done < <(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND stage NOT IN ('done','parked') ORDER BY id" | jq -r '.[].id')
  if [ "$building" -eq 0 ] && [ -z "$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND stage IN ('shaped','tests_built')" | jq -r '.[0].id // empty')" ]; then
    _sp_claim "$repo" || rc=1
  fi
  return "$rc"
}

_spine_tick_locked() {
  local repo rc=0
  # shellcheck source=lib/adapters/sandbox/podman.sh
  declare -F sandbox_run >/dev/null || source "$_SP_DIR/adapters/sandbox/podman.sh"
  while IFS= read -r repo; do
    [ -n "$repo" ] || continue
    _sp_project_tick "$repo" || { log "tick: $repo failed"; rc=1; }
  done < <(db_query "SELECT repo FROM projects ORDER BY repo" | jq -r '.[].repo')
  return "$rc"
}

# spine_tick -- one locked pass; 75 when another tick holds the lock.
spine_tick() {
  (
    spine_lock_try || { log "tick: another tick holds the lock"; exit 75; }
    _spine_tick_locked
  )
}

cmd_tick() {
  local rc=0
  spine_tick || rc=$?
  [ "$rc" -ne 75 ] || return 0
  return "$rc"
}
