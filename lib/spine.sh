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
# Config: IGOR_LABEL (igor), IGOR_ENGINEER (adapter:model:effort[:burst=N], the
# same form as the exam's matrix entry; the sign-off keys on the first three
# fields), IGOR_ITEM_MAX_USD (5), IGOR_BRANCH_PREFIX (igor/), IGOR_TEST_TIMEOUT_S
# (1500), IGOR_MAX_BURSTS (20 capped turns per item), IGOR_SELF_REPO (Igor's own
# repo; derived from the checkout's origin when unset).

_SP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SP_ENGINEER_DEFAULT="anthropic:claude-sonnet-5-5:medium"

# --- small helpers -----------------------------------------------------------

# _sp_cap TEXT [BYTES] -- TEXT cut to BYTES (32KB) with a visible marker.
_sp_cap() {
  local t="$1" n="${2:-32768}"
  if [ "${#t}" -gt "$n" ]; then printf '%s\n\n[truncated by Igor at %s characters]' "${t:0:n}" "$n"; else printf '%s' "$t"; fi
}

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
  SP_TEST_CMD=""; SP_DEPLOY_CMD=""; SP_LIVE_SHA_CMD=""; SP_VERIFY_CMD=""; SP_EGRESS=""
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

# spine_lock_wait -- like spine_lock_try but waits up to IGOR_LOCK_WAIT_S (60).
spine_lock_wait() {
  local i n="${IGOR_LOCK_WAIT_S:-60}"
  for ((i = 0; i <= n; i++)); do
    spine_lock_try && return 0
    [ "$i" -lt "$n" ] && sleep 1
  done
  return 1
}

# _sp_locked CMD ARGS... -- run a mutating command under the tick lock (in a
# subshell, so the lock ends with it). Skipped when the caller already holds it
# (igor-rollback exports IGOR_LOCK_HELD).
_sp_locked() {
  (
    if [ -z "${IGOR_LOCK_HELD:-}" ]; then
      spine_lock_wait || die "a tick holds the lock; try again when it finishes"
    fi
    "$@"
  )
}

# --- secrets, limits, self repo --------------------------------------------------------

# _sp_token_file -- a temp file holding the OAuth token (mode 600) for grep -f, so
# the value never rides argv. Returns 1 when no token is configured, 2 when one is
# configured but unreadable or empty (callers that gate must fail closed on 2).
_sp_token_file() {
  local src="${IGOR_CLAUDE_TOKEN_FILE:-}" tf
  [ -n "$src" ] || return 1
  [ -r "$src" ] || return 2
  tf=$(mktemp) || return 2
  head -n1 "$src" | tr -d '\r\n' > "$tf"
  if [ ! -s "$tf" ]; then command rm -f "$tf"; return 2; fi
  printf '\n' >> "$tf"
  printf '%s\n' "$tf"
}

# _sp_secret_hit FILE... -- 0 when any FILE contains the sandbox's OAuth token
# (fixed-string match; the value is never echoed or put on argv), 1 when clean.
# Fail-closed gate before anything is pushed or posted: a configured token that
# cannot be read, or a grep error (exit 2), counts as a hit.
_sp_secret_hit() {
  local tf rc=0 g=0
  [ "$#" -gt 0 ] || return 1
  tf=$(_sp_token_file) || rc=$?
  if [ "$rc" -eq 1 ]; then return 1; fi
  if [ "$rc" -ne 0 ]; then return 0; fi
  grep -qF -f "$tf" -- "$@" 2>/dev/null || g=$?
  command rm -f "$tf"
  [ "$g" -ne 1 ]
}

# _sp_range_leaks MIRROR A B TMPFILE -- 0 when the credential appears (or the scan
# cannot be made) in what a push of A..B would publish: the diff read as text
# (a NUL byte must not hide a file) and every commit message, author and committer.
_sp_range_leaks() {
  local m="$1" a="$2" b="$3" f="$4"
  if ! { _git -C "$m" diff --text "$a" "$b"
         _git -C "$m" log --format='%an%n%ae%n%cn%n%ce%n%B' "$a..$b"; } > "$f" 2>/dev/null; then
    return 0
  fi
  _sp_secret_hit "$f"
}

# _sp_redact -- stdin with the OAuth token (if configured) replaced by [redacted].
_sp_redact() {
  local tf tok
  if ! tf=$(_sp_token_file); then cat; return 0; fi
  tok=$(head -n1 "$tf"); command rm -f "$tf"
  TOK="$tok" awk '{ while ((i = index($0, ENVIRON["TOK"])) > 0) $0 = substr($0, 1, i - 1) "[redacted]" substr($0, i + length(ENVIRON["TOK"])) } 1'
}

# _sp_park_secret ITEM WHAT -- park without echoing anything the agent wrote.
_sp_park_secret() {
  _sp_park "$1" "$2 contained the model credential (redacted); nothing was pushed or posted"
}

# _sp_post_comment ITEM REPO PR FILE -- a comment from a file. Returns 0 posted,
# 69 forge/network failure, 4 when the item was parked (credential in the text,
# or GitHub rejected the comment with a 4xx).
_sp_post_comment() {
  local id="$1" repo="$2" pr="$3" f="$4" rc=0
  if _sp_secret_hit "$f"; then _sp_park_secret "$id" "a comment Igor was about to post"; return 4; fi
  forge_comment "$repo" "$pr" "$f" || rc=$?
  case "$rc" in
    0) return 0 ;;
    2) _sp_park "$id" "GitHub rejected a comment on #$pr (a 4xx response); not retrying"; return 4 ;;
    *) return 69 ;;
  esac
}

# _sp_repo_key TEXT -- the last two path components of a remote URL or path,
# lowercased (GitHub names are case-insensitive); loose, for comparing only.
_sp_repo_key() {
  local u="${1%/}" r
  u="${u%.git}"; r="${u##*/}"; u="${u%/*}"
  printf '%s/%s\n' "${u##*[:/]}" "$r" | tr '[:upper:]' '[:lower:]'
}

# _sp_derive_self_repo URL -- OWNER/NAME from a remote URL (https, ssh:// or
# scp-style user@host:owner/name). A local path or file:// URL names no GitHub
# repo and is refused.
_sp_derive_self_repo() {
  local u="${1%/}" path
  u="${u%.git}"
  if [[ "$u" =~ ^(https?|ssh|git)://[^/]+/(.+)$ ]]; then path="${BASH_REMATCH[2]}"
  elif [[ "$u" =~ ^[A-Za-z0-9._-]+@[^:/]+:(.+)$ ]]; then path="${BASH_REMATCH[1]}"
  else return 1; fi
  _sp_repo_ok "$path" || return 1
  printf '%s\n' "$path"
}

# _sp_self_repo_name -- Igor's own repo: IGOR_SELF_REPO, else the origin of the
# checkout Igor runs from. Fails when neither is known.
_sp_self_repo_name() {
  local url
  if [ -n "${IGOR_SELF_REPO:-}" ]; then printf '%s\n' "$IGOR_SELF_REPO"; return 0; fi
  [ -n "${IGOR_ROOT:-}" ] || return 1
  url=$(_git -C "$IGOR_ROOT" remote get-url origin 2>/dev/null) || return 1
  _sp_derive_self_repo "$url"
}

# _sp_touches_checkout REPO -- 0 when this project's DEPLOY_CMD (SP_DEPLOY_CMD) acts on
# the deploy checkout: it names IGOR_DEPLOY_CHECKOUT or its path, or the project is the
# one that checkout was cloned from (then any DEPLOY_CMD, even ./deploy.sh, is assumed to).
_sp_touches_checkout() {
  local repo="$1" co="${IGOR_DEPLOY_CHECKOUT:-$HOME/igor}" url
  [ -n "$SP_DEPLOY_CMD" ] || return 1
  [[ "$SP_DEPLOY_CMD" == *IGOR_DEPLOY_CHECKOUT* || "$SP_DEPLOY_CMD" == *"$co"* ]] && return 0
  if [ -d "$co" ] && url=$(_git -C "$co" remote get-url origin 2>/dev/null) \
     && [ "$(_sp_repo_key "$url")" = "$(tr '[:upper:]' '[:lower:]' <<<"$repo")" ]; then return 0; fi
  return 1
}

# --- the status comment ------------------------------------------------------------

_sp_status_body() { # ITEM
  local id="$1" it stage branch pr head note
  it=$(item_get "$id")
  stage=$(jq -r .stage <<<"$it"); branch=$(jq -r '.branch // empty' <<<"$it")
  pr=$(jq -r '.pr // empty' <<<"$it"); head=$(jq -r '.head_sha // empty' <<<"$it")
  # Notes can quote agent text: no HTML comment opener may survive (a forged
  # igor:state marker), and the model credential never goes to GitHub.
  note=$(_sp_ev_last "$id" note)
  note="${note//<!--/&lt;!--}"
  note=$(_sp_redact <<<"$note")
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
    if ! forge_status_upsert "$repo" "$issue" "$f"; then command rm -f "$f"; return 69; fi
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
  # Parking twice (e.g. verify, then the rollback report) keeps the real stage.
  local from; from=$(item_get "$1" | jq -r .stage)
  [ "$from" = parked ] || item_event "$1" parked_from "$from"
  _sp_to "$1" parked parked "$2" "Parked: $2"
}

# --- projects ---------------------------------------------------------------------

_sp_repo_ok() { [[ "$1" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; }

# _sp_project_add REPO YES -- check, record and reconcile one project.
_sp_project_add() {
  local repo="$1" def m rc=0
  shift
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
  _sp_reconcile "$repo" "$@"
}

# --- reconciliation ------------------------------------------------------------------

# _sp_marker_json BODYFILE -- the hidden state JSON, when well formed with a known stage.
_sp_marker_json() {
  local line j
  line=$(grep -o '<!-- igor:state {.*} -->' "$1" | tail -n1) || true
  [ -n "$line" ] || return 1
  j="${line#'<!-- igor:state '}"; j="${j%' -->'}"
  jq -ce --arg st " $ITEM_STAGES " '. as $m | select(type=="object" and (.stage|type=="string") and ($st | contains(" \($m.stage) ")))' <<<"$j" 2>/dev/null
}

# _sp_plan REPO ISSUE -- one JSON line: {stage, branch, head_sha, pr, merge_sha, source}.
_sp_plan() {
  local repo="$1" n="$2" f mk prs pr
  f=$(mktemp) || return 1
  forge_status_get "$repo" "$n" "$f" || { command rm -f "$f"; return 69; }
  prs=$(forge_prs_for_issue "$repo" "$n" "${IGOR_BRANCH_PREFIX:-igor/}") || { command rm -f "$f"; return 69; }
  if mk=$(_sp_marker_json "$f"); then
    pr=$(jq -c '[.[] | select(.merged)] | first // null' <<<"$prs")
    jq -nc --argjson m "$mk" --argjson p "$pr" \
      '{stage:$m.stage, branch:($m.branch // ""), head_sha:($m.head_sha // ""), pr:($m.pr // null), merge_sha:($p.merge_commit_sha // null), author:null, source:"Igor status comment"}'
  else
    jq -nc --argjson prs "$prs" '
      ([$prs[] | select(.state=="open")] | first) as $o | ([$prs[] | select(.merged)] | first) as $m
      | if $o != null then {stage:"you", branch:$o.head_ref, head_sha:$o.head_sha, pr:$o.number, merge_sha:null, author:$o.author, source:"open pull request"}
        elif $m != null then {stage:"deployed", branch:$m.head_ref, head_sha:$m.head_sha, pr:$m.number, merge_sha:$m.merge_commit_sha, author:$m.author, source:"merged pull request, not verified"}
        else {stage:"shaped", branch:"", head_sha:"", pr:null, merge_sha:null, author:null, source:"bare issue"} end'
  fi
  command rm -f "$f"
}

# _sp_reconcile REPO YES -- adopt GitHub's state for ready issues Igor has no item for.
_sp_reconcile() {
  local repo="$1" yes="" others="" a ready n plans="" plan answer id tl title body ticket bot au ok
  shift
  for a in "$@"; do
    case "$a" in --yes) yes=--yes ;; --include-others) others=1 ;; *) die "unknown option: $a" ;; esac
  done
  bot=$(forge_bot_login) || return 69
  ready=$(forge_issues_ready "$repo" "${IGOR_LABEL:-igor}") || return 69
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    [ -z "$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND issue=$n" | jq -r '.[0].id // empty')" ] || continue
    plan=$(_sp_plan "$repo" "$n") || return 69
    au=$(jq -r '.author // empty' <<<"$plan"); ok=true
    if [ -n "$au" ] && [ "$au" != "${IGOR_OPERATOR_LOGIN:-}" ] && [ "$au" != "$bot" ] && [ -z "$others" ]; then ok=false; fi
    plans+=$(jq -c --argjson n "$n" --argjson ok "$ok" '. + {issue:$n, adopt:$ok}' <<<"$plan")$'\n'
  done < <(jq -r 'sort_by(.number) | .[].number' <<<"$ready")
  if [ -z "$plans" ]; then log "reconcile $repo: nothing to adopt"; return 0; fi
  printf '%s' "$plans" | jq -r '"\(if .adopt then "adopt" else "skip (author not the operator or the App; --include-others)" end)\t\(.issue)\t\(.stage)\t\(.source)\t\(if .pr then "PR #\(.pr)" else "no PR" end)\t\(.author // "-")"' \
    | while IFS=$'\t' read -r verb n st src prs au; do
      printf '%s %s#%s at %s (%s; %s by %s)\n' "$verb" "$repo" "$n" "$st" "$src" "$prs" "$au" >&2
    done
  if [ "$yes" != --yes ]; then
    printf 'Adopt these? [y/N] ' >&2
    read -r answer || answer=""
    [ "$answer" = y ] || [ "$answer" = Y ] || { log "nothing adopted"; return 0; }
  fi
  while IFS= read -r plan; do
    [ -n "$plan" ] || continue
    [ "$(jq -r .adopt <<<"$plan")" = true ] || continue
    n=$(jq -r .issue <<<"$plan")
    title=$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .title' <<<"$ready")
    body=$(_sp_cap "$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .body' <<<"$ready")")
    id=$(item_claim "$repo" "$n" adopted)
    ticket=$(jq -nc --arg t "$title" --arg b "$body" '{title:$t, body:$b}')
    item_event "$id" ticket "$ticket"
    item_set "$id" stage "$(jq -r .stage <<<"$plan")"
    [ -z "$(jq -r .branch <<<"$plan")" ] || item_set "$id" branch "$(jq -r .branch <<<"$plan")"
    [ "$(jq -r .pr <<<"$plan")" = null ] || item_set "$id" pr "$(jq -r .pr <<<"$plan")"
    [ -z "$(jq -r .head_sha <<<"$plan")" ] || item_set "$id" head_sha "$(jq -r .head_sha <<<"$plan")"
    [ "$(jq -r .merge_sha <<<"$plan")" = null ] || item_event "$id" merge_sha "$(jq -r .merge_sha <<<"$plan")"
    item_event "$id" adopted "$(jq -r '"\(.stage) (\(.source))"' <<<"$plan")"
    tl=$(forge_issue_timeline "$repo" "$n") || tl='[]'
    jq -r '.[] | [.event, .actor, .at] | @tsv' <<<"$tl" | while IFS=$'\t' read -r ev actor at; do
      item_event "$id" "github:$ev" "$actor $at" github
    done
    _sp_note "$id" "Igor adopted this ticket at stage $(jq -r .stage <<<"$plan")."
    _sp_status "$id" || return 69
    log "adopted $repo#$n at $(jq -r .stage <<<"$plan")"
  done <<<"$plans"
}

cmd_project() {
  local sub="${1:-}"
  shift || true
  case "$sub" in
    add)
      [ -n "${1:-}" ] || die "usage: igor project add REPO [--yes]"
      _sp_locked _sp_project_add "$@" ;;
    list)
      db_query "SELECT repo, default_branch, onboarded_at FROM projects ORDER BY repo" \
        | jq -r '.[] | "\(.repo)\t\(.default_branch)\t\(.onboarded_at)"' ;;
    reconcile)
      [ -n "${1:-}" ] || die "usage: igor project reconcile REPO [--yes]"
      db_query "SELECT repo FROM projects WHERE repo=$(db_quote "$1")" | jq -e 'length==1' >/dev/null || die "$1 is not a project; run: igor project add $1"
      _sp_locked _sp_reconcile "$@" ;;
    *) die "usage: igor project add|list|reconcile REPO" ;;
  esac
}

# --- the tick ---------------------------------------------------------------------

# _sp_spend ITEM -- sum the item's ledger rows into items.spend_usd; echo it.
_sp_spend() {
  local v
  v=$(db_query "SELECT COALESCE(SUM(cost_usd),0) AS s FROM ledger WHERE ref LIKE $(db_quote "spine:$1:%")" | jq -r '.[0].s')
  item_set "$1" spend_usd "$v"
  printf '%s\n' "$v"
}

# _sp_over_budget ITEM -- 0 when the item's spend is over IGOR_ITEM_MAX_USD.
_sp_over_budget() {
  local s; s=$(_sp_spend "$1")
  awk -v s="$s" -v m="${IGOR_ITEM_MAX_USD:-5}" 'BEGIN{exit !(s > m)}'
}

_sp_slug() {
  local s
  s=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-' | sed -e 's/--*/-/g' -e 's/^-//' -e 's/-$//' | cut -c1-40 | sed 's/-$//')
  printf '%s\n' "${s:-work}"
}

# _sp_capture FILE CAP CMD... -- stdout+stderr into FILE (first CAP bytes),
# draining the rest; returns CMD's status.
_sp_capture() {
  local f="$1" cap="$2" rc
  shift 2
  command rm -f "$f.rc"
  { rc=0; "$@" 2>&1 9>&- || rc=$?; echo "$rc" > "$f.rc"; } | { head -c "$cap" > "$f"; cat > /dev/null; }
  rc=$(cat "$f.rc" 2>/dev/null) || rc=1
  command rm -f "$f.rc"
  [[ "$rc" =~ ^[0-9]+$ ]] || rc=1
  return "$rc"
}

# _sp_sandbox_cmd MIRROR REF WORKDIR CMD OUTFILE -- CMD (bash -c) in the
# sandbox on a fresh clone of REF; its output (capped) goes to OUTFILE.
_sp_sandbox_cmd() {
  local m="$1" ref="$2" w="$3" cmd="$4" outf="$5" rc=0
  command rm -rf "$w"; mkdir -p "$w/sb"
  git_fresh_clone "$m" "$ref" "$w/clone" || return 1
  _sp_capture "$outf" 1000000 sandbox_run "$w/clone" "${IGOR_TEST_TIMEOUT_S:-1500}" "$w/sb" -- \
    bash -c "$cmd" igor-grade || rc=$?
  command rm -rf "$w"
  return "$rc"
}

# _sp_packet ITEM MIRROR BASE -- the engineer's packet: the same engineer_packet
# the exam builds (lib/model.sh), fed from the item's ticket, handoff and feedback.
_sp_packet() {
  local id="$1" m="$2" base="$3" t fb last_built hb
  t=$(_sp_ev_last "$id" ticket)
  hb=$(handoff_last "$id" | jq -r '.body // empty')
  last_built=$(_sp_ev_last_id "$id" built)
  fb=$(db_query "SELECT detail FROM item_events WHERE item_id=$id AND kind='feedback' AND id>$last_built ORDER BY id" | jq -r '.[].detail')
  engineer_packet "$m" "$base" "$(jq -r .title <<<"$t")" "$(jq -r .body <<<"$t")" "$hb" "$fb"
}

# _sp_engineer_cfg -- split IGOR_ENGINEER (adapter:model:effort[:burst=N], the
# exam's matrix form) into SP_ENG_ADAPTER/MODEL/EFFORT/BURST and SP_ENG_GATE (what
# the sign-off is matched on, burst included). With no :burst, the burst is the
# signed-off run's, so production runs what the exam graded; empty means the
# adapter's default turn cap.
_sp_engineer_cfg() {
  local cfg="${IGOR_ENGINEER:-$SP_ENGINEER_DEFAULT}" bpart
  SP_ENG_BURST=""
  IFS=: read -r SP_ENG_ADAPTER SP_ENG_MODEL SP_ENG_EFFORT bpart <<<"$cfg"
  if [ -n "$bpart" ]; then
    [[ "$bpart" =~ ^burst=([0-9]+)$ ]] || return 1
    SP_ENG_BURST="${BASH_REMATCH[1]}"
  else
    SP_ENG_BURST=$(gate_signed_burst "$IGOR_ROOT/evals/engineer" "$SP_ENG_ADAPTER" "$SP_ENG_MODEL" "$SP_ENG_EFFORT")
  fi
  SP_ENG_GATE="$SP_ENG_ADAPTER:$SP_ENG_MODEL:$SP_ENG_EFFORT"
  [ -z "$SP_ENG_BURST" ] || SP_ENG_GATE="$SP_ENG_GATE:burst=$SP_ENG_BURST"
}

# _sp_round_fail ITEM REASON [BODYFILE] -- a failed round: count it, keep the
# failure as the handoff for the next packet, park after three.
_sp_round_fail() {
  local id="$1" reason="$2" body="${3:-}" r
  r=$(( $(item_get "$id" | jq -r .rounds) + 1 ))
  item_set "$id" rounds "$r"
  handoff_save "$id" shaped failed "$reason" "$body"
  item_event "$id" round_failed "round $r: $reason"
  if [ "$r" -ge 3 ]; then
    _sp_park "$id" "three rounds failed (last: $reason); reconsider the approach"
  else
    _sp_note "$id" "Round $r failed: $reason. Igor will try again."
    _sp_status "$id"
  fi
}

# _sp_build ITEM -- shaped -> tests_built: an engineer turn on a fresh clone,
# the bundle imported to the item's branch, TEST_CMD run in a sandbox. A turn
# that ends at its turn cap (turn_cap) is not a failure: its commits are imported
# and the next tick resumes in a fresh turn from its handoff, as the exam's burst
# chain does.
_sp_build() {
  local id="$1" it repo issue def branch rounds m base ref w out kind status prev
  local tbase head bf tf sumf gate
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); issue=$(jq -r .issue <<<"$it")
  branch=$(jq -r '.branch // empty' <<<"$it"); rounds=$(jq -r .rounds <<<"$it")
  def=$(db_query "SELECT default_branch FROM projects WHERE repo=$(db_quote "$repo")" | jq -r '.[0].default_branch')
  if _sp_over_budget "$id"; then
    _sp_park "$id" "over the item budget (IGOR_ITEM_MAX_USD=${IGOR_ITEM_MAX_USD:-5}); stopping before another turn"
    return 0
  fi
  if ! _sp_engineer_cfg; then
    _sp_park "$id" "IGOR_ENGINEER is malformed (want adapter:model:effort[:burst=N])"
    return 0
  fi
  gate="$SP_ENG_GATE"
  if ! gate_require "$IGOR_ROOT/evals/engineer" "$gate" 2>/dev/null; then
    _sp_park "$id" "the engineer prompt is not signed off for $gate (run the exam and sign off), so Igor will not run a turn"
    return 0
  fi
  m=$(git_mirror "$repo") || return 69
  base=$(_git -C "$m" rev-parse "refs/remotes/origin/$def^{commit}") || return 1
  if ! _sp_cfg_load "$m" "$base"; then
    _sp_park "$id" "no usable .igor/config on $def"; return 0
  fi
  # Egress hosts come from the base commit's config, never from the agent's tree.
  # shellcheck disable=SC2086  # a space-separated list; each host is validated by sandbox_egress_up
  sandbox_egress_up $SP_EGRESS || return 1
  sandbox_secret_sync || return 1
  w="${IGOR_STATE_DIR:?}/work/item-$id"; command rm -rf "$w"; mkdir -p "$w"
  # Resume from the branch when the mirror has it (a recorded branch may not exist yet).
  ref="$base"
  if [ -n "$branch" ] && _git -C "$m" rev-parse -q --verify "refs/heads/$branch^{commit}" >/dev/null 2>&1; then ref="refs/heads/$branch"; fi
  git_fresh_clone "$m" "$ref" "$w/clone" || { command rm -rf "$w"; return 1; }
  _sp_packet "$id" "$m" "$base" > "$w/packet.md"
  out="$w/out"; mkdir -p "$out"
  if [ -n "$SP_ENG_BURST" ]; then
    IGOR_TURN_MAX_TURNS="$SP_ENG_BURST" model_turn engineer "spine:$id:r$rounds" "$SP_ENG_ADAPTER" "$SP_ENG_MODEL" "${SP_ENG_EFFORT:--}" \
      "$IGOR_ROOT/evals/engineer/prompt.md" "$w/packet.md" "$w/clone" "$out" || true
  else
    model_turn engineer "spine:$id:r$rounds" "$SP_ENG_ADAPTER" "$SP_ENG_MODEL" "${SP_ENG_EFFORT:--}" \
      "$IGOR_ROOT/evals/engineer/prompt.md" "$w/packet.md" "$w/clone" "$out" || true
  fi
  _sp_spend "$id" >/dev/null
  kind=$(jq -r '.kind // "other"' "$out/meta.json" 2>/dev/null || echo other)
  status=""; [ ! -f "$out/handoff.status" ] || status=$(head -c 40 "$out/handoff.status" | tr -d '\r\n')
  bf="$out/handoff.body"; [ -f "$bf" ] || bf=""
  sumf="$out/handoff.summary"; [ -f "$sumf" ] || sumf=""
  case "$kind" in
    ok|turn_cap) ;;
    limit|auth)
      item_event "$id" turn_blocked "$kind"
      _sp_note "$id" "The model is unavailable ($kind); Igor will retry next tick."
      _sp_status "$id"; command rm -rf "$w"; return 0 ;;
    *)
      _sp_round_fail "$id" "the engineer turn ended with $kind: $(jq -r '.detail // ""' "$out/meta.json" 2>/dev/null | head -c 300)" "$bf"
      command rm -rf "$w"; return 0 ;;
  esac
  if [ "$kind" = ok ] && [ "$status" != "done" ]; then
    handoff_save "$id" shaped "${status:-unknown}" "$(head -c 300 "$out/handoff.summary" 2>/dev/null)" "$bf"
    _sp_park "$id" "the engineer stopped as ${status:-unknown}: $(head -c 300 "$out/handoff.summary" 2>/dev/null | tr -d '\r\n')"
    command rm -rf "$w"; return 0
  fi
  # What the agent wrote must not carry the model credential anywhere Igor will push or post.
  if _sp_secret_hit ${bf:+"$bf"} ${sumf:+"$sumf"}; then
    _sp_park_secret "$id" "the engineer's handoff"; command rm -rf "$w"; return 0
  fi
  if [ "$(jq -r '.bundle // false' "$out/meta.json")" != true ]; then
    if [ "$kind" = turn_cap ]; then
      _sp_burst_resume "$id" "$bf" "$w"; command rm -rf "$w"; return 0
    fi
    handoff_save "$id" shaped "done" "$(head -c 300 "$out/handoff.summary" 2>/dev/null)" "$bf"
    _sp_round_fail "$id" "the engineer made no commits" "$bf"; command rm -rf "$w"; return 0
  fi
  [ -n "$branch" ] || branch="${IGOR_BRANCH_PREFIX:-igor/}$issue-$(_sp_slug "$(_sp_ev_last "$id" ticket | jq -r .title)")"
  # Record the branch before the import so a crash between the two leaves a trail.
  item_set "$id" branch "$branch"
  tbase=$(jq -r .base "$out/meta.json")
  prev=$(_git -C "$m" rev-parse -q --verify "refs/heads/$branch^{commit}" 2>/dev/null || true)
  if ! head=$(git_bundle_import "$m" "$out/result.bundle" "$branch" "$tbase"); then
    if [ "$kind" = turn_cap ]; then
      _sp_burst_resume "$id" "$bf" "$w"
    else
      handoff_save "$id" shaped "done" "$(head -c 300 "$out/handoff.summary" 2>/dev/null)" "$bf"
      _sp_round_fail "$id" "the engineer's bundle did not import" "$bf"
    fi
    command rm -rf "$w"; return 0
  fi
  if _sp_range_leaks "$m" "$tbase" "$head" "$w/agent.diff"; then
    if [ -n "$prev" ]; then _git -C "$m" update-ref "refs/heads/$branch" "$prev"; else _git -C "$m" update-ref -d "refs/heads/$branch"; fi
    _sp_park_secret "$id" "the engineer's commits"; command rm -rf "$w"; return 0
  fi
  if [ -n "${IGOR_OPERATOR_COAUTHOR:-}" ]; then head=$(git_coauthor "$m" "$branch" "$tbase") || return 1; fi
  if [ "$kind" = turn_cap ]; then
    _sp_burst_resume "$id" "$bf" "$w"; command rm -rf "$w"; return 0
  fi
  handoff_save "$id" shaped "done" "$(head -c 300 "$out/handoff.summary" 2>/dev/null)" "$bf"
  tf="$w/test.out"
  if _sp_sandbox_cmd "$m" "refs/heads/$branch" "$w/t" "$SP_TEST_CMD" "$tf"; then
    item_event "$id" tests_output "$(tail -c 3000 "$tf" | tr -d '\0')"
    item_event "$id" built "$head"
    _sp_to "$id" tests_built tests_passed "$head" "Tests pass on \`$branch\`; opening a pull request next."
  else
    { [ -z "$bf" ] || { cat "$bf"; printf '\n\n'; }
      printf '## Test failure\n\n`%s` failed on your branch. Output (tail):\n\n' "$SP_TEST_CMD"
      tail -c 6000 "$tf" | tr -d '\0'; } > "$w/failure.md"
    _sp_round_fail "$id" "TEST_CMD failed" "$w/failure.md"
  fi
  command rm -rf "$w"
}

# _sp_burst_resume ITEM BODYFILE WORKDIR -- a turn that hit its turn cap: keep its
# handoff for the next packet and stay at shaped without counting a failed round;
# the item budget and IGOR_MAX_BURSTS bound the chain.
_sp_burst_resume() {
  local id="$1" bf="$2" w="$3" n
  if [ -z "$bf" ] || [ ! -s "$bf" ]; then printf '(the previous burst left no handoff note)\n' > "$w/nohandoff"; bf="$w/nohandoff"; fi
  handoff_save "$id" shaped turn_cap "ran out of turns; resuming" "$bf"
  item_event "$id" burst "turn cap reached"
  n=$(db_query "SELECT count(*) AS n FROM item_events WHERE item_id=$id AND kind='burst' AND id>$(_sp_ev_last_id "$id" unparked)" | jq -r '.[0].n')
  if [ "$n" -ge "${IGOR_MAX_BURSTS:-20}" ]; then
    _sp_park "$id" "the engineer hit its turn cap $n times without finishing; reconsider the approach"
    return 0
  fi
  _sp_note "$id" "The engineer's turn hit its cap; Igor resumes in a fresh turn from its handoff (burst $n)."
  _sp_status "$id"
}

# --- PR, approvals, merge ----------------------------------------------------------

_sp_pr_body() { # ITEM MIRROR BASE HEAD -- the PR description
  local id="$1" m="$2" base="$3" head="$4" repo issue t files lines h
  repo=$(item_get "$id" | jq -r .repo); issue=$(item_get "$id" | jq -r .issue)
  t=$(_sp_ev_last "$id" ticket)
  read -r files lines < <(git_diff_stat "$m" "$base" "$head")
  h=$(handoff_last "$id")
  printf 'Ticket: [%s#%s](https://github.com/%s/issues/%s) -- %s\n\n' "$repo" "$issue" "$repo" "$issue" "$(jq -r .title <<<"$t")"
  printf '## Summary\n\n%s\n\n## Handoff\n\n%s\n\n' "$(_sp_cap "$(jq -r '.summary // ""' <<<"$h")" 2000)" "$(_sp_cap "$(jq -r '.body // ""' <<<"$h")" 20000)"
  printf '## Diff\n\n%s file(s) changed, %s line(s) added or removed.\n\n' "$files" "$lines"
  printf '## Tests\n\n`%s` passed in the sandbox on this branch.\n\n' "${SP_TEST_CMD:-TEST_CMD}"
  _sp_ev_last "$id" tests_output | sed 's/^/    /'
  if _git -C "$m" diff --name-only "$base" "$head" | grep -qx '.igor/config'; then
    printf '\n**Harness note:** this pull request changes `.igor/config`. Igor reads a ticket'"'"'s TEST, DEPLOY and VERIFY commands from the default branch BEFORE the merge, so this change only governs later tickets; review it as configuration that will run commands.\n'
  fi
  printf '\nThis pull request needs the operator'"'"'s approval before Igor merges it; a new push voids earlier approvals.\n'
}

# _sp_open_pr ITEM -- tests_built -> pr_open: push, open (or reuse) the PR.
_sp_open_pr() {
  local id="$1" it repo branch def m base head pr f first rc
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); branch=$(jq -r .branch <<<"$it"); pr=$(jq -r '.pr // empty' <<<"$it")
  def=$(db_query "SELECT default_branch FROM projects WHERE repo=$(db_quote "$repo")" | jq -r '.[0].default_branch')
  m=$(git_mirror "$repo") || return 69
  base=$(_git -C "$m" rev-parse "refs/remotes/origin/$def^{commit}") || return 1
  _sp_cfg_load "$m" "$base" || true
  head=$(_git -C "$m" rev-parse "refs/heads/$branch^{commit}") || return 1
  f=$(mktemp) || return 1
  _sp_pr_body "$id" "$m" "$base" "$head" > "$f"
  # Fail closed before anything leaves the machine: the diff and the body must not hold the credential.
  if _sp_range_leaks "$m" "$base" "$head" "$f.diff" || _sp_secret_hit "$f"; then
    command rm -f "$f" "$f.diff"; _sp_park_secret "$id" "the branch or the pull request text"; return 0
  fi
  command rm -f "$f.diff"
  rc=0; git_push "$m" "$branch" || rc=$?
  if [ "$rc" -eq 3 ]; then
    command rm -f "$f"
    _sp_retry_or_park "$id" push_rejected "the push of $branch was rejected (the remote branch has commits Igor does not have)"
    return 0
  elif [ "$rc" -ne 0 ]; then
    command rm -f "$f"; return 69
  fi
  first=0; [ -n "$pr" ] || first=1
  if [ "$first" -eq 1 ]; then
    rc=0; pr=$(forge_pr_open "$repo" "$branch" "$def" "$(_sp_ev_last "$id" ticket | jq -r .title)" "$f") || rc=$?
    command rm -f "$f"
    if [ "$rc" -eq 2 ]; then _sp_park "$id" "GitHub rejected the pull request (a 4xx response); not retrying"; return 0
    elif [ "$rc" -ne 0 ]; then return 69; fi
    item_set "$id" pr "$pr"
  else
    command rm -f "$f"
  fi
  item_set "$id" head_sha "$head"
  if [ "$first" -eq 0 ]; then
    f=$(mktemp); printf 'Igor pushed new work (head `%s`). Earlier approvals no longer apply; this head needs a fresh approval.\n' "$head" > "$f"
    rc=0; _sp_post_comment "$id" "$repo" "$pr" "$f" || rc=$?
    command rm -f "$f"
    [ "$rc" -ne 4 ] || return 0
    [ "$rc" -eq 0 ] || return "$rc"
  fi
  _sp_to "$id" pr_open pr_opened "$pr@$head" "Pull request #$pr is open; waiting for the operator."
}

_sp_has_approval() { # ITEM SHA [CHANNEL]
  local c=""; [ -z "${3:-}" ] || c=" AND channel=$(db_quote "$3")"
  [ "$(db_query "SELECT count(*) AS n FROM approvals WHERE item_id=$1 AND sha=$(db_quote "$2")$c" | jq -r '.[0].n')" -gt 0 ]
}

# _sp_publish_approval ITEM SHA -- set igor/approval and say so on the PR, once per SHA.
_sp_publish_approval() {
  local id="$1" sha="$2" it repo pr ch f rc
  [ -z "$(db_query "SELECT id FROM item_events WHERE item_id=$id AND kind='approval_posted' AND detail=$(db_quote "$sha") LIMIT 1" | jq -r '.[0].id // empty')" ] || return 0
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); pr=$(jq -r .pr <<<"$it")
  ch=$(db_query "SELECT group_concat(channel) AS c FROM approvals WHERE item_id=$id AND sha=$(db_quote "$sha")" | jq -r '.[0].c')
  forge_check "$repo" "$sha" igor/approval success "approved by the operator via $ch" || return 69
  f=$(mktemp) || return 1
  printf 'Igor recorded the operator'"'"'s approval of `%s` (channel: %s). Igor will merge exactly this commit.\n' "$sha" "$ch" > "$f"
  rc=0; _sp_post_comment "$id" "$repo" "$pr" "$f" || rc=$?
  command rm -f "$f"
  [ "$rc" -eq 0 ] || return "$rc"
  item_event "$id" approval_posted "$sha"
}

# _sp_cr_baseline ITEM SHA IDS -- note which of the operator's CHANGES_REQUESTED
# reviews on SHA an approval of SHA has already seen (IDS: comma-separated ids).
# Only a newer one revokes it. Written again when the operator re-approves.
_sp_cr_baseline() {
  local id="$1" sha="$2" ids="$3" last
  last=$(db_query "SELECT detail FROM item_events WHERE item_id=$id AND kind='approval_cr' AND detail LIKE $(db_quote "$sha %") ORDER BY id DESC LIMIT 1" | jq -r '.[0].detail // empty')
  [ "$last" = "$sha $ids" ] || item_event "$id" approval_cr "$sha $ids"
}

# _sp_cr_ids STATE_JSON -- ids of the operator's CHANGES_REQUESTED reviews on the head, comma-joined.
_sp_cr_ids() { jq -r '[.head_changes_requested[]?.id | tostring] | join(",")' <<<"$1"; }

# _sp_approval_revoked ITEM SHA STATE_JSON -- 0 when the operator has a
# CHANGES_REQUESTED review on SHA that the approval did not see (a newer one).
_sp_approval_revoked() {
  local id="$1" sha="$2" st="$3" last seen cur c
  last=$(db_query "SELECT detail FROM item_events WHERE item_id=$id AND kind='approval_cr' AND detail LIKE $(db_quote "$sha %") ORDER BY id DESC LIMIT 1" | jq -r '.[0].detail // empty')
  seen=",${last#"$sha "},"
  cur=$(_sp_cr_ids "$st")
  [ -n "$cur" ] || return 1
  local IFS=,
  for c in $cur; do
    [[ "$seen" == *",$c,"* ]] || return 0
  done
  return 1
}

# _sp_record_approval ITEM SHA CHANNEL CR_IDS -- check-then-act.
_sp_record_approval() {
  local id="$1" sha="$2" ch="$3" ids="${4:-}"
  if ! _sp_has_approval "$id" "$sha" "$ch"; then
    db_exec "INSERT INTO approvals(item_id,sha,channel) VALUES ($id,$(db_quote "$sha"),$(db_quote "$ch"))"
    item_event "$id" approved "$ch:$sha"
  fi
  _sp_cr_baseline "$id" "$sha" "$ids"
  _sp_publish_approval "$id" "$sha"
}

# _sp_feedback_text STATE_JSON -- the operator's review text as plain lines.
_sp_feedback_text() {
  jq -r '.feedback[] | if .type=="inline" then "- inline on \(.path)\(if .line then ":\(.line)" else "" end): \(.body)" else "- review (\(.state)): \(.body)" end' <<<"$1"
}

# --- conflicts ---------------------------------------------------------------------

_sp_conflict_packet() { # ITEM MIRROR BASE TIP CLONE -- the resolution turn's packet
  local id="$1" m="$2" base="$3" tip="$4" clone="$5" t h
  t=$(_sp_ev_last "$id" ticket); h=$(handoff_last "$id" | jq -r '.body // empty')
  printf '## Merge conflict\n\nThe default branch moved and now conflicts with this ticket'"'"'s branch. A merge of the\ndefault branch into your branch is in progress in /work (conflict markers in the files\nbelow). Resolve every conflict keeping the intent of both sides, run the repository'"'"'s\nfull check, and finish the merge with `git commit` (a merge commit; do not rebase).\n\n### Conflicted files\n\n'
  _git -C "$clone" diff --name-only --diff-filter=U | sed 's/^/- /'
  printf '\n### Their side (default branch), commits not on your branch\n\n'
  _git -C "$m" log --format='- %h %s' "$tip..$base" | head -n 30
  printf '\n### Your side, commits on this branch\n\n'
  _git -C "$m" log --format='- %h %s' "$base..$tip" | head -n 30
  printf '\n## Ticket\n\n# %s\n\n%s\n' "$(jq -r .title <<<"$t")" "$(jq -r .body <<<"$t")"
  [ -z "$h" ] || printf '\n## Handoff from your previous session\n\n%s\n' "$h"
}

# _sp_conflict_fail ITEM REASON BRANCH TIP MIRROR -- put the mirror's branch back; park after two failures.
_sp_conflict_fail() {
  local id="$1" reason="$2" branch="$3" tip="$4" m="$5" last
  _git -C "$m" update-ref "refs/heads/$branch" "$tip"
  item_event "$id" conflict_failed "$reason"
  last=$(_sp_ev_last_id "$id" conflict_resolved)
  if [ "$(_sp_ev_count_since "$id" conflict_failed "$last")" -ge 2 ]; then
    _sp_park "$id" "the merge conflict with the default branch could not be resolved twice (last: $reason)"
  else
    _sp_note "$id" "Resolving the merge conflict failed ($reason); Igor will try once more."
    _sp_status "$id"
  fi
}

# _sp_resolve ITEM -- merge the default branch into the PR branch (never rewriting
# history), by plumbing when it merges cleanly, else with an engineer turn.
_sp_resolve() {
  local id="$1" it repo pr branch def m base tip tree mc head w out tf bf rounds f diff
  local prc
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); pr=$(jq -r .pr <<<"$it"); branch=$(jq -r .branch <<<"$it")
  rounds=$(_sp_ev_count_since "$id" conflict_failed 0)
  def=$(db_query "SELECT default_branch FROM projects WHERE repo=$(db_quote "$repo")" | jq -r '.[0].default_branch')
  if _sp_over_budget "$id"; then _sp_park "$id" "over the item budget (IGOR_ITEM_MAX_USD=${IGOR_ITEM_MAX_USD:-5}); not resolving the conflict"; return 0; fi
  m=$(git_mirror "$repo") || return 69
  base=$(_git -C "$m" rev-parse "refs/remotes/origin/$def^{commit}") || return 1
  tip=$(_git -C "$m" rev-parse "refs/heads/$branch^{commit}") || return 1
  _sp_cfg_load "$m" "$base" || { _sp_park "$id" "no usable .igor/config on $def"; return 0; }
  if _git -C "$m" merge-base --is-ancestor "$base" "$tip"; then
    _sp_conflict_fail "$id" "the branch already contains $def, so the conflict is not a textual one" "$branch" "$tip" "$m"; return 0
  fi
  # shellcheck disable=SC2086  # a space-separated host list
  sandbox_egress_up $SP_EGRESS || return 1
  sandbox_secret_sync || return 1
  w="${IGOR_STATE_DIR:?}/work/conflict-$id"; command rm -rf "$w"; mkdir -p "$w"
  if tree=$(_git -C "$m" merge-tree --write-tree "$tip" "$base" 2>/dev/null); then
    # Through _git (no user or system config, signing off) with the bot identity in the environment.
    mc=$(printf 'Merge %s into %s\n' "$def" "$branch" \
        | GIT_AUTHOR_NAME="${IGOR_GIT_NAME:-igor}" GIT_AUTHOR_EMAIL="${IGOR_GIT_EMAIL:-igor@localhost}" \
          GIT_COMMITTER_NAME="${IGOR_GIT_NAME:-igor}" GIT_COMMITTER_EMAIL="${IGOR_GIT_EMAIL:-igor@localhost}" \
          _git -C "$m" commit-tree "$tree" -p "$tip" -p "$base") \
      || { command rm -rf "$w"; return 1; }
    _git -C "$m" update-ref "refs/heads/$branch" "$mc" "$tip" || { command rm -rf "$w"; return 1; }
    head="$mc"
    item_event "$id" conflict_mode "clean merge"
  else
    git_fresh_clone "$m" "refs/heads/$branch" "$w/clone" || { command rm -rf "$w"; return 1; }
    _git -C "$w/clone" fetch -q "$m" "$base" || { command rm -rf "$w"; return 1; }
    _git -C "$w/clone" merge --no-commit --no-ff "$base" >/dev/null 2>&1 || true
    _sp_conflict_packet "$id" "$m" "$base" "$tip" "$w/clone" > "$w/packet.md"
    out="$w/out"; mkdir -p "$out"
    if ! _sp_engineer_cfg || ! gate_require "$IGOR_ROOT/evals/engineer" "$SP_ENG_GATE" 2>/dev/null; then
      _sp_park "$id" "the engineer prompt is not signed off, so Igor will not run a conflict turn"; command rm -rf "$w"; return 0
    fi
    IGOR_TURN_MAX_TURNS="${SP_ENG_BURST:-${IGOR_TURN_MAX_TURNS:-80}}" \
      model_turn engineer "spine:$id:c$rounds" "$SP_ENG_ADAPTER" "$SP_ENG_MODEL" "${SP_ENG_EFFORT:--}" \
      "$IGOR_ROOT/evals/engineer/prompt.md" "$w/packet.md" "$w/clone" "$out" || true
    _sp_spend "$id" >/dev/null
    bf="$out/handoff.body"; [ -f "$bf" ] || bf=""
    if [ "$(jq -r '.kind // "other"' "$out/meta.json" 2>/dev/null)" != ok ] || [ "$(jq -r '.bundle // false' "$out/meta.json")" != true ]; then
      _sp_conflict_fail "$id" "the resolution turn produced no merge commit" "$branch" "$tip" "$m"; command rm -rf "$w"; return 0
    fi
    if ! head=$(git_bundle_import "$m" "$out/result.bundle" "$branch" "$(jq -r .base "$out/meta.json")"); then
      _sp_conflict_fail "$id" "the resolution bundle did not import" "$branch" "$tip" "$m"; command rm -rf "$w"; return 0
    fi
    if ! _git -C "$m" rev-list --parents -n1 "$head" | awk -v t="$tip" -v b="$base" 'NF==3 && (($2==t && $3==b) || ($2==b && $3==t)) {ok=1} END{exit !ok}'; then
      _sp_conflict_fail "$id" "the result is not a merge of $def into the branch" "$branch" "$tip" "$m"; command rm -rf "$w"; return 0
    fi
    item_event "$id" conflict_mode "engineer turn"
  fi
  if [ -n "${IGOR_OPERATOR_COAUTHOR:-}" ]; then head=$(git_coauthor "$m" "$branch" "$tip") || return 1; fi
  tf="$w/test.out"
  if ! _sp_sandbox_cmd "$m" "refs/heads/$branch" "$w/t" "$SP_TEST_CMD" "$tf"; then
    _sp_conflict_fail "$id" "TEST_CMD failed after merging $def" "$branch" "$tip" "$m"; command rm -rf "$w"; return 0
  fi
  if _sp_range_leaks "$m" "$tip" "$head" "$w/resolution.diff"; then
    _git -C "$m" update-ref "refs/heads/$branch" "$tip"; command rm -rf "$w"
    _sp_park_secret "$id" "the conflict resolution"; return 0
  fi
  prc=0; git_push "$m" "$branch" || prc=$?
  if [ "$prc" -ne 0 ]; then
    _git -C "$m" update-ref "refs/heads/$branch" "$tip"; command rm -rf "$w"
    if [ "$prc" -eq 3 ]; then
      _sp_retry_or_park "$id" push_rejected "the push of the merge into $branch was rejected (the remote branch has commits Igor does not have)"
      return 0
    fi
    return 69
  fi
  diff=$(_git -C "$m" show --cc --format= "$head" | head -c 60000 | tr -d '\0' | sed 's/^/    /')
  f=$(mktemp)
  {
    printf 'Igor merged `%s` into this branch (a merge commit; history is not rewritten) because it conflicted. New head: `%s`.\n' "$def" "$head"
    printf 'Tests pass. The earlier approval no longer applies; this head needs a fresh approval.\n\n'
    printf 'Resolution diff (what the merge commit changed relative to both parents):\n\n'
    if [ -n "$diff" ]; then printf '%s\n' "$diff"; else printf '    (clean merge: nothing needed manual resolution)\n'; fi
  } > "$f"
  prc=0; _sp_post_comment "$id" "$repo" "$pr" "$f" || prc=$?
  command rm -f "$f"
  [ "$prc" -ne 4 ] || { command rm -rf "$w"; return 0; }
  [ "$prc" -eq 0 ] || { command rm -rf "$w"; return "$prc"; }
  item_set "$id" head_sha "$head"
  item_event "$id" conflict_resolved "$head"
  command rm -rf "$w"
  _sp_to "$id" you awaiting_you "$head" "Merged \`$def\` into the branch to clear a conflict; waiting for the operator's approval of \`$head\`."
}

# _sp_review ITEM -- pr_open / you: approvals, merge, feedback.
_sp_review() {
  local id="$1" it repo pr st stage head cur fp last fbfp fb msha rc
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it"); pr=$(jq -r .pr <<<"$it"); stage=$(jq -r .stage <<<"$it")
  st=$(forge_pr_state "$repo" "$pr") || return 69
  head=$(jq -r .head_sha <<<"$st"); cur=$(jq -r '.head_sha // empty' <<<"$it")
  if [ "$(jq -r .merged <<<"$st")" = true ]; then
    msha=$(forge_pr_merge_sha "$repo" "$pr") || return 69
    item_event "$id" merge_sha "$msha"
    _sp_to "$id" merged merged "$msha" "Merged as \`$msha\`."; return 0
  fi
  if [ "$(jq -r .state <<<"$st")" != open ]; then
    _sp_park "$id" "the pull request #$pr was closed without merging"; return 0
  fi
  if [ "$head" != "$cur" ]; then
    item_set "$id" head_sha "$head"
    item_event "$id" head_moved "$head"
    _sp_note "$id" "The head moved to \`$head\`; earlier approvals no longer apply."
  fi
  case "$(jq -r '.branch // empty' <<<"$it")" in "${IGOR_BRANCH_PREFIX:-igor/}"*)
    if [ "$(forge_pr_mergeable "$repo" "$pr")" = false ]; then _sp_resolve "$id"; return; fi ;;
  esac
  if [ "$(jq -r .approved <<<"$st")" = true ]; then
    rc=0; _sp_record_approval "$id" "$head" github "$(_sp_cr_ids "$st")" || rc=$?
    [ "$rc" -ne 4 ] || return 0
  fi
  # An approval is revocable: a CHANGES_REQUESTED review on this head that the approval
  # had not seen (newer than it) voids it, whichever channel recorded it.
  if _sp_has_approval "$id" "$head" && _sp_approval_revoked "$id" "$head" "$st"; then
    log "item $id: the operator requested changes on $head after approving it; not merging"
    [ "$(_sp_ev_last "$id" note)" = "The operator requested changes on \`$head\` after approving it; Igor will not merge." ] \
      || _sp_note "$id" "The operator requested changes on \`$head\` after approving it; Igor will not merge."
  elif _sp_has_approval "$id" "$head"; then
    rc=0; _sp_publish_approval "$id" "$head" || rc=$?
    [ "$rc" -ne 4 ] || return 0
    [ "$rc" -eq 0 ] || return 69
    rc=0; forge_pr_merge "$repo" "$pr" "$head" || rc=$?
    if [ "$rc" -eq 69 ]; then return 69
    elif [ "$rc" -ne 0 ]; then
      log "item $id: merge of #$pr at $head refused"
      _sp_retry_or_park "$id" merge_refused "GitHub refused to merge #$pr at \`$head\`"
      return 0
    fi
    msha=$(forge_pr_merge_sha "$repo" "$pr") || return 69
    item_event "$id" merge_sha "$msha"
    _sp_to "$id" merged merged "$msha" "Merged as \`$msha\` (approved head \`$head\`)."; return 0
  fi
  if [ "$stage" = pr_open ]; then _sp_to "$id" you awaiting_you "$head" "Waiting for the operator's approval of \`$head\`."; else _sp_status "$id"; fi
  # Event-driven: nothing more to do until the review state changes.
  fp=$(jq -cS . <<<"$st" | sha256_hex)
  last=$(_sp_ev_last "$id" review_fp)
  [ "$fp" != "$last" ] || return 0
  item_event "$id" review_fp "$fp"
  case "$(jq -r '.branch // empty' <<<"$it")" in "${IGOR_BRANCH_PREFIX:-igor/}"*) ;; *) return 0 ;; esac
  if [ "$(jq -r .changes_requested <<<"$st")" = true ]; then
    fbfp=$(jq -cS '.feedback' <<<"$st" | sha256_hex)
    if [ "$fbfp" != "$(_sp_ev_last "$id" feedback_fp)" ]; then
      fb=$(_sp_cap "$(_sp_feedback_text "$st")")
      item_event "$id" feedback "$fb"
      item_event "$id" feedback_fp "$fbfp"
      item_set "$id" rounds "$(( $(jq -r .rounds <<<"$it") + 1 ))"
      _sp_to "$id" shaped changes_requested "$head" "The operator requested changes; Igor is reworking."
    fi
  fi
}

# cmd_approve REPO#PR [--yes] -- the operator's approval through Igor itself.
cmd_approve() { _sp_locked _sp_approve "$@"; }
_sp_approve() {
  local t="${1:-}" yes="${2:-}" repo pr id it st head h answer
  [[ "$t" =~ ^([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#([0-9]+)$ ]] || die "usage: igor approve REPO#PR [--yes]"
  repo="${BASH_REMATCH[1]}"; pr="${BASH_REMATCH[2]}"
  id=$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND pr=$pr" | jq -r '.[0].id // empty')
  [ -n "$id" ] || die "no Igor item has $repo#$pr"
  it=$(item_get "$id")
  case "$(jq -r .stage <<<"$it")" in pr_open|you) ;; *) die "$repo#$pr is at stage $(jq -r .stage <<<"$it"), not waiting for approval" ;; esac
  st=$(forge_pr_state "$repo" "$pr") || die "cannot read $repo#$pr"
  [ "$(jq -r .state <<<"$st")" = open ] || die "$repo#$pr is not open"
  head=$(jq -r .head_sha <<<"$st"); h=$(handoff_last "$id")
  {
    printf 'Ticket:  %s#%s  %s\n' "$repo" "$(jq -r .issue <<<"$it")" "$(_sp_ev_last "$id" ticket | jq -r .title)"
    printf 'Summary: %s\n' "$(jq -r '.summary // ""' <<<"$h")"
    printf 'Head:    %s\n' "$head"
    printf 'PR:      https://github.com/%s/pull/%s\n' "$repo" "$pr"
  } >&2
  if [ "$yes" != --yes ]; then
    printf 'Approve %s#%s at %s? [y/N] ' "$repo" "$pr" "${head:0:12}" >&2
    read -r answer || answer=""
    [ "$answer" = y ] || [ "$answer" = Y ] || { log "not approved"; return 1; }
  fi
  _sp_record_approval "$id" "$head" harness "$(_sp_cr_ids "$st")"
  log "approved $repo#$pr at $head"
}

# --- deploy, verify, finish ---------------------------------------------------------

# _sp_hcmd CMD OUTFILE -- a harness-side command from the default branch's
# .igor/config, via bash -c (never eval'd in this shell); output capped. It
# sees IGOR_MERGE_SHA (the one reviewed commit to deploy) and IGOR_DEPLOY_CHECKOUT.
_sp_hcmd() {
  _sp_capture "$2" 200000 env IGOR_MERGE_SHA="${SP_MSHA:-}" IGOR_DEPLOY_CHECKOUT="${IGOR_DEPLOY_CHECKOUT:-$HOME/igor}" \
    bash -c "$1" igor-deploy
}

# _sp_live_sha -- LIVE_SHA_CMD's first line (empty when unset or failing).
_sp_live_sha() {
  [ -n "$SP_LIVE_SHA_CMD" ] || return 0
  env IGOR_MERGE_SHA="${SP_MSHA:-}" IGOR_DEPLOY_CHECKOUT="${IGOR_DEPLOY_CHECKOUT:-$HOME/igor}" \
    bash -c "$SP_LIVE_SHA_CMD" igor-deploy 2>/dev/null 9>&- | head -n1 || true
}

# _sp_merged_cfg ITEM -- mirror in $SP_M, merge in $SP_MSHA, and the config of the
# PRE-MERGE default-branch commit (the merge's first parent) in SP_*; a PR's own
# .igor/config never governs its own deploy. Returns 3 after parking when it
# cannot load (fail closed), 69 when the mirror cannot be fetched.
_sp_merged_cfg() {
  local id="$1" repo msha
  repo=$(item_get "$id" | jq -r .repo); msha=$(_sp_ev_last "$id" merge_sha)
  SP_M=""; SP_MSHA=""; SP_PRE=""
  SP_TEST_CMD=""; SP_DEPLOY_CMD=""; SP_LIVE_SHA_CMD=""; SP_VERIFY_CMD=""; SP_EGRESS=""
  [[ "$msha" =~ ^[0-9a-f]{40,64}$ ]] || { _sp_park "$id" "no merge sha is recorded"; return 3; }
  SP_M=$(git_mirror "$repo") || return 69
  SP_MSHA="$msha"
  if ! SP_PRE=$(_git -C "$SP_M" rev-parse -q --verify "$msha^1^{commit}" 2>/dev/null) \
     || ! _sp_cfg_load "$SP_M" "$SP_PRE"; then
    SP_PRE=""
    _sp_park "$id" "cannot load .igor/config from before the merge of $msha; refusing to run its commands"
    return 3
  fi
}

# _sp_retry_or_park ITEM KIND REASON -- count a transient failure; park on the third.
_sp_retry_or_park() {
  local id="$1" kind="$2" reason="$3"
  item_event "$id" "$kind" "$reason"
  if [ "$(_sp_ev_count_since "$id" "$kind" "$(_sp_ev_last_id "$id" unparked)")" -ge 3 ]; then
    _sp_park "$id" "$reason (three attempts)"
  else
    _sp_note "$id" "$reason; Igor will retry."
    _sp_status "$id"
  fi
}

# --- self-deploy safety --------------------------------------------------------------

_sp_sd_file() { printf '%s/self-deploy.json\n' "${IGOR_STATE_DIR:?}"; }

# _sp_self_deploy_record ITEM LAST_GOOD -- before Igor's own repo deploys, note the
# checkout's current SHA where igor-rollback (outside the repo) can read it.
_sp_self_deploy_record() {
  local id="$1" good="$2" it repo f
  it=$(item_get "$id"); repo=$(jq -r .repo <<<"$it")
  _sp_self_repo "$id" || return 0
  f=$(_sp_sd_file)
  if [ -f "$f" ] && [ "$(jq -r '.item' "$f")" = "$id" ]; then return 0; fi
  jq -n --arg repo "$repo" --argjson item "$id" --argjson issue "$(jq .issue <<<"$it")" --argjson pr "$(jq '.pr // null' <<<"$it")" \
    --arg good "$good" --arg co "${IGOR_DEPLOY_CHECKOUT:-$HOME/igor}" \
    '{repo:$repo, item:$item, issue:$issue, pr:$pr, last_good_sha:$good, checkout:$co, ticks_since:0, rolled_back:false}' > "$f.tmp" \
    && command mv -f "$f.tmp" "$f"
}

# _sp_self_deploy_age -- each tick after a self-deploy ages the record by one.
_sp_self_deploy_age() {
  local f; f=$(_sp_sd_file)
  [ -f "$f" ] || return 0
  jq '.ticks_since = ((.ticks_since // 0) + 1)' "$f" > "$f.tmp" && command mv -f "$f.tmp" "$f"
}

# cmd_rollback_ack -- the operator reverted the bad merge; self-deploys may run again.
cmd_rollback_ack() { _sp_locked _sp_rollback_ack; }
_sp_rollback_ack() {
  local f; f=$(_sp_sd_file)
  [ -f "$f" ] || { log "no rollback to acknowledge"; return 0; }
  command rm -f "$f"
  log "rollback acknowledged; self-deploys are allowed again"
}

# cmd_rollback_report -- run (by igor-rollback, from the rolled-back checkout) to
# record the rollback: event, a comment on the merged PR, the item parked, the issue open.
cmd_rollback_report() { _sp_locked _sp_rollback_report; }
_sp_rollback_report() {
  local f id repo issue pr tmp
  f=$(_sp_sd_file)
  [ -f "$f" ] || die "no self-deploy record"
  id=$(jq -r .item "$f"); repo=$(jq -r .repo "$f"); issue=$(jq -r .issue "$f"); pr=$(jq -r '.pr // empty' "$f")
  item_event "$id" rollback "reset to $(jq -r .last_good_sha "$f")"
  tmp=$(mktemp)
  printf 'The tick failed shortly after this change was deployed, so Igor rolled the deploy checkout back to `%s`. The bad merge is still on main and needs a revert; the ticket is parked, and further self-deploys are blocked until the operator runs `igor rollback-ack`.\n' "$(jq -r .last_good_sha "$f")" > "$tmp"
  [ -z "$pr" ] || forge_comment "$repo" "$pr" "$tmp" || log "rollback: could not comment on #$pr"
  command rm -f "$tmp"
  forge_issue_reopen "$repo" "$issue" || log "rollback: could not reopen $repo#$issue"
  _sp_park "$id" "rolled back: the tick failed within the rollback window after this deploy"
}

# _sp_self_repo ITEM -- 0 when the item belongs to Igor's own repo.
_sp_self_repo() {
  local self; self=$(_sp_self_repo_name) || return 1
  [ "$(item_get "$1" | jq -r .repo | tr '[:upper:]' '[:lower:]')" = "$(tr '[:upper:]' '[:lower:]' <<<"$self")" ]
}

# _sp_deploy ITEM -- merged -> deployed: DEPLOY_CMD (pinned to the merge sha, and
# only a fast-forward of what is live), then LIVE_SHA_CMD must equal the merge commit.
_sp_deploy() {
  local id="$1" o live good r=0 sd self
  _sp_merged_cfg "$id" || { r=$?; [ "$r" -eq 3 ] && return 0; return "$r"; }
  sd=$(_sp_sd_file)
  # A DEPLOY_CMD that acts on the deploy checkout is a self-deploy. Never deploy unarmed:
  # Igor's own repo must resolve and match this project (case-insensitively), else park.
  if _sp_touches_checkout "$(item_get "$id" | jq -r .repo)"; then
    if ! self=$(_sp_self_repo_name); then
      _sp_park "$id" "DEPLOY_CMD acts on IGOR_DEPLOY_CHECKOUT but Igor's own repo is unknown (set IGOR_SELF_REPO, or give the checkout an https or ssh origin), so the rollback cannot be armed; refusing to deploy"
      return 0
    fi
    if ! _sp_self_repo "$id"; then
      _sp_park "$id" "DEPLOY_CMD acts on IGOR_DEPLOY_CHECKOUT but Igor's own repo is $self, not this project; the rollback cannot be armed for it, so refusing to deploy"
      return 0
    fi
  fi
  if _sp_self_repo "$id" && [ -f "$sd" ] && [ "$(jq -r '.rolled_back // false' "$sd")" = true ]; then
    _sp_note "$id" "Not deploying: a self-deploy rollback is unacknowledged (the bad merge is still on main and needs a revert, then \`igor rollback-ack\`)."
    _sp_status "$id" || return 69
    return 0
  fi
  live=$(_sp_live_sha)
  if [ -n "$live" ] && [ "$live" != "$SP_MSHA" ] \
     && ! _git -C "$SP_M" merge-base --is-ancestor "$live" "$SP_MSHA" 2>/dev/null; then
    _sp_park "$id" "the merge commit $SP_MSHA is not a fast-forward of the live checkout (live at $live); refusing to deploy"
    return 0
  fi
  if [ -n "$live" ] && [ -z "$(_sp_ev_last "$id" last_good)" ] \
     && _git -C "$SP_M" merge-base --is-ancestor "$live" "$SP_PRE" 2>/dev/null; then
    item_event "$id" last_good "$live"
  fi
  o=$(mktemp) || return 1
  if [ -n "$SP_DEPLOY_CMD" ] && ! _sp_hcmd "$SP_DEPLOY_CMD" "$o"; then
    _sp_retry_or_park "$id" deploy_failed "DEPLOY_CMD failed: $(tail -c 300 "$o" | tr -d '\0')"
    command rm -f "$o"; return 0
  fi
  command rm -f "$o"
  good=$(_sp_ev_last "$id" last_good)
  [ -z "$good" ] || _sp_self_deploy_record "$id" "$good"
  if [ -n "$SP_LIVE_SHA_CMD" ]; then
    live=$(_sp_live_sha)
    if [ "$live" != "$SP_MSHA" ]; then
      _sp_retry_or_park "$id" deploy_mismatch "the live checkout is at '${live:-unknown}', not the merge commit $SP_MSHA"
      return 0
    fi
  fi
  _sp_to "$id" deployed deployed "$SP_MSHA" "Deployed \`$SP_MSHA\`; verifying next."
}

# _sp_verify ITEM -- deployed -> verified: VERIFY_CMD in a sandbox at the merge sha.
_sp_verify() {
  local id="$1" w o r=0
  _sp_merged_cfg "$id" || { r=$?; [ "$r" -eq 3 ] && return 0; return "$r"; }
  if [ -n "$SP_VERIFY_CMD" ]; then
    # shellcheck disable=SC2086  # a space-separated host list
    sandbox_egress_up $SP_EGRESS || return 1
    w="${IGOR_STATE_DIR:?}/work/verify-$id"; command rm -rf "$w"; mkdir -p "$w"; o="$w/out"
    if ! _sp_sandbox_cmd "$SP_M" "$SP_MSHA" "$w/v" "$SP_VERIFY_CMD" "$o"; then
      item_event "$id" verify_output "$(tail -c 3000 "$o" 2>/dev/null | tr -d '\0')"
      command rm -rf "$w"
      _sp_park "$id" "verification failed at $SP_MSHA (VERIFY_CMD)"
      # A bad self-deploy must trip the rollback: fail the tick.
      if _sp_self_repo "$id"; then return 1; fi
      return 0
    fi
    command rm -rf "$w"
  fi
  _sp_to "$id" verified verified "$SP_MSHA" "Verified \`$SP_MSHA\`."
}

# _sp_finish ITEM -- verified -> done: close the issue.
_sp_finish() {
  local id="$1" it
  it=$(item_get "$id")
  forge_issue_close "$(jq -r .repo <<<"$it")" "$(jq -r .issue <<<"$it")" || return 69
  _sp_to "$id" "done" "done" "closed" "Done: merged, deployed and verified."
}

# _sp_item_step ITEM -- advance one item by one stage.
_sp_item_step() {
  local id="$1" stage
  _sp_status "$id" || return 69
  stage=$(item_get "$id" | jq -r .stage)
  case "$stage" in
    shaped) _sp_build "$id" ;;
    tests_built) _sp_open_pr "$id" ;;
    pr_open|you) _sp_review "$id" ;;
    merged) _sp_deploy "$id" ;;
    deployed) _sp_verify "$id" ;;
    verified) _sp_finish "$id" ;;
    *) ;;
  esac
}

# _sp_claim REPO -- claim the lowest-numbered ready issue Igor has no item for.
_sp_claim() {
  local repo="$1" ready n title body id
  ready=$(forge_issues_ready "$repo" "${IGOR_LABEL:-igor}") || return 69
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    [ -z "$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND issue=$n" | jq -r '.[0].id // empty')" ] || continue
    title=$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .title' <<<"$ready")
    body=$(_sp_cap "$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .body' <<<"$ready")")
    id=$(item_claim "$repo" "$n" started)
    item_event "$id" ticket "$(jq -nc --arg t "$title" --arg b "$body" '{title:$t, body:$b}')"
    item_event "$id" claimed "$repo#$n"
    _sp_note "$id" "Claimed; next Igor builds it."
    _sp_status "$id" || return 69
    log "claimed $repo#$n"
    return 0
  done < <(jq -r 'sort_by(.number) | .[].number' <<<"$ready")
}

# _sp_project_tick REPO
_sp_project_tick() {
  local repo="$1" id building=0 stage rc=0 r net=0
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    stage=$(item_get "$id" | jq -r .stage)
    case "$stage" in
      shaped|tests_built)
        # One item builds at a time; a second waits its turn.
        if [ "$building" -eq 1 ]; then continue; fi
        building=1 ;;
    esac
    r=0; _sp_item_step "$id" || r=$?
    if [ "$r" -eq 69 ]; then net=1; elif [ "$r" -ne 0 ]; then rc=1; fi
  done < <(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND stage NOT IN ('done','parked') ORDER BY id" | jq -r '.[].id')
  if [ "$building" -eq 0 ] && [ -z "$(db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND stage IN ('shaped','tests_built')" | jq -r '.[0].id // empty')" ]; then
    r=0; _sp_claim "$repo" || r=$?
    if [ "$r" -eq 69 ]; then net=1; elif [ "$r" -ne 0 ]; then rc=1; fi
  fi
  if [ "$rc" -ne 0 ]; then return 1; fi
  if [ "$net" -eq 1 ]; then return 69; fi
  return 0
}

_spine_tick_locked() {
  local repo rc=0 r
  # shellcheck source=lib/adapters/sandbox/podman.sh
  declare -F sandbox_run >/dev/null || source "$_SP_DIR/adapters/sandbox/podman.sh"
  _sp_self_deploy_age
  while IFS= read -r repo; do
    [ -n "$repo" ] || continue
    r=0; _sp_project_tick "$repo" || r=$?
    if [ "$r" -ne 0 ]; then
      log "tick: $repo failed ($r)"
      # a hard failure (1) outranks a forge/network failure (69)
      if [ "$r" -eq 1 ] || [ "$rc" -eq 0 ]; then rc="$r"; fi
    fi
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

# _sp_ping [fail] -- tell healthchecks.io (URL from a file, handed to curl on stdin).
_sp_ping() {
  local f="${IGOR_HEALTHCHECK_URL_FILE:-}" url
  [ -n "$f" ] && [ -r "$f" ] || return 0
  url=$(head -n1 "$f" | tr -d '\r\n')
  [ -n "$url" ] || return 0
  [ "${1:-}" != fail ] || url="${url%/}/fail"
  printf 'url = "%s"\n' "$url" | curl -fsS -m 10 --retry 2 --config - -o /dev/null >/dev/null 2>&1 \
    || log "healthcheck ping failed"
  return 0
}

_sp_in_rollback_window() {
  local f; f=$(_sp_sd_file)
  [ -f "$f" ] || return 1
  [ "$(jq -r '.rolled_back // false' "$f")" = false ] \
    && [ "$(jq -r '.ticks_since // 0' "$f")" -le "${IGOR_ROLLBACK_WINDOW:-3}" ]
}

cmd_tick() {
  local rc=0
  spine_tick || rc=$?
  [ "$rc" -ne 75 ] || return 0
  # A forge/network error (69) right after a self-deploy may BE the bad deploy:
  # inside the rollback window it counts as a failure so the rollback fires.
  if [ "$rc" -eq 69 ] && _sp_in_rollback_window; then rc=1; fi
  if [ "$rc" -eq 0 ]; then _sp_ping; else _sp_ping fail; fi  # 69 (forge/network) pings /fail too, but is not a unit failure
  return "$rc"
}

# cmd_unpark REPO#ISSUE -- resume a parked item at the stage it was parked from.
cmd_unpark() { _sp_locked _sp_unpark "$@"; }
_sp_unpark() {
  local id from
  [[ "${1:-}" =~ ^([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#([0-9]+)$ ]] || die "usage: igor unpark REPO#ISSUE"
  id=$(db_query "SELECT id FROM items WHERE repo=$(db_quote "${BASH_REMATCH[1]}") AND issue=${BASH_REMATCH[2]} AND stage='parked'" | jq -r '.[0].id // empty')
  [ -n "$id" ] || die "no parked item for $1"
  from=$(_sp_ev_last "$id" parked_from); from="${from:-shaped}"
  case "$from" in parked|done) die "cannot resume at stage $from" ;; esac
  if [ "$from" = shaped ] && [ -n "$(_sp_ev_last "$id" merge_sha)" ]; then
    die "this item was merged (a merge sha is recorded); it cannot go back to shaped. Resume it by fixing what parked it, or close it by hand"
  fi
  [ "$from" != shaped ] || item_set "$id" rounds 0
  _sp_to "$id" "$from" unparked "by the operator, resuming at $from" "Unparked by the operator; Igor resumes at $from."
}

# cmd_setup -- install igor-rollback outside the repo and the systemd user units.
cmd_setup() {
  local root="${IGOR_ROOT:-$(igor_root)}" bin="$HOME/.local/bin" units="$HOME/.config/systemd/user" u
  mkdir -p "$bin" "$units"
  install -m 755 "$root/contrib/igor-rollback" "$bin/igor-rollback"
  for u in igor-tick.service igor-tick.timer igor-rollback.service; do
    install -m 644 "$root/contrib/systemd/$u" "$units/$u"
  done
  log "installed $bin/igor-rollback and the units in $units; then: systemctl --user daemon-reload && systemctl --user enable --now igor-tick.timer"
}
