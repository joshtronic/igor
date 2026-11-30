#!/usr/bin/env bash
# lib/git.sh -- git plumbing for Igor.
#
# Security model: agents run in a container on a fresh clone and may be
# prompt-injected, so anything in their clone (hooks, .git/config such as
# core.fsmonitor / core.sshCommand, filters, include.path) must never run
# as the harness user. The harness therefore never runs git inside an
# agent-touched directory. Work comes back only as a `git bundle` file
# (pure data) imported into the harness's own mirror with hooks disabled.
#
# Config: IGOR_STATE_DIR, IGOR_GIT_REMOTE_BASE (default https://github.com/),
# IGOR_GIT_NAME / IGOR_GIT_EMAIL (bot identity), IGOR_OPERATOR_COAUTHOR
# ("Name <email>" for the Co-authored-by trailer).

_GIT_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/adapters/forge/github.sh
source "$_GIT_LIB_DIR/adapters/forge/github.sh"

# _git ARGS... -- every harness git call goes through here. The user's
# system/global config is ignored (filters such as git-lfs smudge, submodule
# recursion, aliases) and hooks, fsmonitor and attributes files are off, so
# checking out or inspecting agent-written trees cannot run code. fd 9 (the
# tick's flock) is closed for git and gc never detaches, so no background git
# process can outlive the tick holding the lock. Only
# file:// style local paths are allowed; _git_net adds https for the real
# remote.
_git() {
  env GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    git -c core.hooksPath=/dev/null -c core.fsmonitor=false \
        -c core.attributesFile=/dev/null -c protocol.allow=never \
        -c protocol.file.allow=always -c commit.gpgsign=false \
        -c gc.autoDetach=false "$@" 9>&-
}
_git_net() { _git -c protocol.https.allow=always "$@"; }

# _git_ident -- bot identity flags, one per line.
_git_ident() {
  printf '%s\n' -c "user.name=${IGOR_GIT_NAME:-igor}" -c "user.email=${IGOR_GIT_EMAIL:-igor@localhost}"
}

# _git_authed REPO CMD... -- run CMD with a per-call token handed over via
# GIT_ASKPASS and a mode-600 temp file. Runs in a subshell with its own
# traps so the caller's traps are untouched; the file is removed on every
# path.
_git_authed() {
  local repo="$1"
  shift
  (
    tok=$(github_token "$repo") || exit 1
    tf=$(umask 077; mktemp "${TMPDIR:-/tmp}/igor-git-token.XXXXXX") || exit 1
    trap 'command rm -f "$tf"' EXIT
    trap 'exit 1' INT TERM HUP
    chmod 600 "$tf"
    printf '%s\n' "$tok" > "$tf"
    tok=""
    export GIT_ASKPASS="$_GIT_LIB_DIR/git-askpass.sh" IGOR_GIT_TOKEN_FILE="$tf" GIT_TERMINAL_PROMPT=0
    "$@"
  )
}

# _git_mirror_repo MIRROR -- OWNER/NAME from the mirror's directory name.
_git_mirror_repo() {
  local b; b=$(basename "$1" .git)
  printf '%s/%s\n' "${b%%__*}" "${b#*__}"
}

# git_mirror REPO -- create or refresh the bare mirror; echo its path.
# Remote branches land in refs/remotes/origin/*; local refs/heads/* are
# only fast-forwarded (or created), so unpublished imported branches are
# never clobbered.
git_mirror() {
  local repo="$1" m base b sha cur
  [[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "bad repo: $repo" >&2; return 1; }
  base="${IGOR_GIT_REMOTE_BASE:-https://github.com/}"
  m="${IGOR_STATE_DIR:?}/mirrors/${repo%%/*}__${repo#*/}.git"
  if [ ! -d "$m" ]; then
    mkdir -p "$(dirname "$m")"
    _git init -q --bare "$m" || return 1
    _git -C "$m" remote add origin "$base$repo" || return 1
  fi
  _git_authed "$repo" _git_net -C "$m" fetch -q --prune --no-tags origin \
    '+refs/heads/*:refs/remotes/origin/*' || return 1
  while read -r b sha; do
    [ -n "$b" ] || continue
    cur=$(_git -C "$m" rev-parse -q --verify "refs/heads/$b" 2>/dev/null || true)
    if [ -z "$cur" ] || _git -C "$m" merge-base --is-ancestor "$cur" "$sha" 2>/dev/null; then
      _git -C "$m" update-ref "refs/heads/$b" "$sha" || return 1
    fi
  done < <(_git -C "$m" for-each-ref --format='%(refname:strip=3) %(objectname)' refs/remotes/origin)
  printf '%s\n' "$m"
}

# git_fresh_clone MIRROR REF DIR -- detached checkout of REF in a new clone
# with the bot identity and no remotes.
git_fresh_clone() {
  local m="$1" ref="$2" dir="$3" sha
  sha=$(_git -C "$m" rev-parse -q --verify "refs/heads/$ref^{commit}" 2>/dev/null \
     || _git -C "$m" rev-parse -q --verify "$ref^{commit}" 2>/dev/null) \
     || { echo "unknown ref: $ref" >&2; return 1; }
  _git clone -q --no-hardlinks --no-checkout "$m" "$dir" || return 1
  _git -C "$dir" cat-file -e "$sha^{commit}" 2>/dev/null \
    || _git -C "$dir" fetch -q "$m" "$sha" || return 1
  _git -C "$dir" checkout -q --detach "$sha" || return 1
  _git -C "$dir" remote remove origin || return 1
  _git -C "$dir" config user.name "${IGOR_GIT_NAME:-igor}"
  _git -C "$dir" config user.email "${IGOR_GIT_EMAIL:-igor@localhost}"
}

# git_bundle_import MIRROR BUNDLE BRANCH BASE_SHA -- import an agent's
# bundle (data only) as refs/heads/BRANCH; echo the new head. BRANCH must
# sit under IGOR_BRANCH_PREFIX (default igor/) and an existing branch only
# moves forward. The bundle is copied to a private harness file first so
# the agent cannot swap it between verify and fetch.
git_bundle_import() {
  local m="$1" bundle="$2" branch="$3" base="$4" cp rc
  case "$bundle" in
    /*) ;;
    *) echo "bundle path must be absolute" >&2; return 1 ;;
  esac
  [[ "$bundle" != *::* ]] || { echo "bad bundle path" >&2; return 1; }
  { [ -f "$bundle" ] && [ ! -L "$bundle" ]; } || { echo "bundle is not a regular file" >&2; return 1; }
  cp=$(umask 077; mktemp "${TMPDIR:-/tmp}/igor-bundle.XXXXXX") || return 1
  if ! cat -- "$bundle" > "$cp"; then command rm -f "$cp"; return 1; fi
  _git_bundle_import_copy "$m" "$cp" "$branch" "$base"
  rc=$?
  command rm -f "$cp"
  return "$rc"
}

_git_bundle_import_copy() {
  local m="$1" bundle="$2" branch="$3" base="$4" tmp head cur prefix="${IGOR_BRANCH_PREFIX:-igor/}"
  if ! { [[ "$branch" == "$prefix"* ]] && [[ "$branch" =~ ^[A-Za-z0-9._/-]+$ ]] && [[ "$branch" != *..* ]]; }; then
    echo "branch must be under $prefix: $branch" >&2; return 1
  fi
  [[ "$base" =~ ^[0-9a-f]{40,64}$ ]] || { echo "bad base sha" >&2; return 1; }
  _git -C "$m" cat-file -e "$base^{commit}" 2>/dev/null \
    || { echo "base $base not in mirror" >&2; return 1; }
  _git -C "$m" bundle verify "$bundle" >/dev/null 2>&1 \
    || { echo "bundle failed verification" >&2; return 1; }
  tmp="refs/igor/import/$$"
  _git -c transfer.fsckObjects=true -C "$m" fetch -q --no-tags --no-write-fetch-head \
      "$bundle" "+HEAD:$tmp" >/dev/null 2>&1 \
    || { echo "bundle fetch failed" >&2; return 1; }
  head=$(_git -C "$m" rev-parse "$tmp^{commit}") || return 1
  if ! _git -C "$m" merge-base --is-ancestor "$base" "$head"; then
    _git -C "$m" update-ref -d "$tmp"
    echo "bundle is not based on $base" >&2; return 1
  fi
  cur=$(_git -C "$m" rev-parse -q --verify "refs/heads/$branch^{commit}" 2>/dev/null || true)
  if [ -n "$cur" ] && ! _git -C "$m" merge-base --is-ancestor "$cur" "$head"; then
    _git -C "$m" update-ref -d "$tmp"
    echo "refusing non-fast-forward import to $branch" >&2; return 1
  fi
  _git -C "$m" update-ref "refs/heads/$branch" "$head" || return 1
  _git -C "$m" update-ref -d "$tmp"
  printf '%s\n' "$head"
}

# git_coauthor MIRROR BRANCH BASE_SHA -- add the operator Co-authored-by
# trailer to every commit in BASE..BRANCH (minus anything already on a
# remote branch, e.g. main merged into the PR branch) that lacks it; echo
# the new head. Pure plumbing: commit-tree per commit with parents mapped
# to their rewritten selves, so merges survive, author and dates are kept,
# and nothing is checked out.
git_coauthor() {
  local m="$1" branch="$2" base="$3" tip c trailer head msg newmsg tree new
  local an ae ad cd info p
  local -a parents args fields
  local -A map=()
  [ -n "${IGOR_OPERATOR_COAUTHOR:-}" ] || { echo "IGOR_OPERATOR_COAUTHOR is not set" >&2; return 1; }
  [[ "$IGOR_OPERATOR_COAUTHOR" != *$'\n'* ]] || { echo "bad IGOR_OPERATOR_COAUTHOR" >&2; return 1; }
  trailer="Co-authored-by: $IGOR_OPERATOR_COAUTHOR"
  tip=$(_git -C "$m" rev-parse --verify "refs/heads/$branch^{commit}") || return 1
  while read -r c; do
    [ -n "$c" ] || continue
    read -ra fields < <(_git -C "$m" rev-list --parents -1 "$c")
    parents=(); args=()
    for p in "${fields[@]:1}"; do
      parents+=("${map[$p]:-$p}")
      args+=(-p "${map[$p]:-$p}")
    done
    msg=$(_git -C "$m" cat-file commit "$c" | sed '1,/^$/d')
    if [ "${parents[*]}" = "${fields[*]:1}" ] && grep -qxF -- "$trailer" <<<"$msg"; then
      map[$c]=$c; continue
    fi
    newmsg=$(printf '%s\n' "$msg" | _git -C "$m" interpret-trailers --if-exists addIfDifferent --trailer "$trailer") || return 1
    tree=$(_git -C "$m" rev-parse "$c^{tree}") || return 1
    info=$(_git -C "$m" log -1 --date=raw --format='%an%n%ae%n%ad%n%cd' "$c") || return 1
    { read -r an; read -r ae; read -r ad; read -r cd; } <<<"$info"
    new=$(printf '%s\n' "$newmsg" | GIT_AUTHOR_NAME="$an" GIT_AUTHOR_EMAIL="$ae" GIT_AUTHOR_DATE="$ad" \
        GIT_COMMITTER_NAME="${IGOR_GIT_NAME:-igor}" GIT_COMMITTER_EMAIL="${IGOR_GIT_EMAIL:-igor@localhost}" \
        GIT_COMMITTER_DATE="$cd" _git -C "$m" commit-tree "$tree" "${args[@]}") || return 1
    map[$c]="$new"
  done < <(_git -C "$m" rev-list --reverse --topo-order "$tip" "^$base" --not --remotes=origin)
  head="${map[$tip]:-$tip}"
  if [ "$head" != "$tip" ]; then
    _git -C "$m" update-ref "refs/heads/$branch" "$head" "$tip" || return 1
  fi
  printf '%s\n' "$head"
}

# git_push MIRROR BRANCH -- plain fast-forward push. Never forces; rework
# lands as new commits. Returns 3 when the remote REFUSED the push (rejected,
# non-fast-forward, a protected branch or a hook), 1 for anything else
# (network, auth): the first is a state to retry-or-park, not an outage.
git_push() {
  local m="$1" branch="$2" repo err rc=0
  repo=$(_git_mirror_repo "$m")
  err=$(mktemp) || return 1
  _git_authed "$repo" _git_net -C "$m" push -q origin "refs/heads/$branch:refs/heads/$branch" 2>"$err" || rc=$?
  if [ "$rc" -ne 0 ]; then
    head -c 2000 "$err" >&2
    if grep -qE '\[(remote )?rejected\]|non-fast-forward|protected branch|pre-receive hook declined' "$err"; then rc=3; else rc=1; fi
  fi
  command rm -f "$err"
  return "$rc"
}

# git_diff_stat MIRROR BASE HEAD -- echo "FILES LINES" (added+deleted).
git_diff_stat() {
  _git -C "$1" diff --numstat "$2" "$3" \
    | awk '{ f++; if ($1 != "-") l += $1 + $2 } END { printf "%d %d\n", f, l }'
}
