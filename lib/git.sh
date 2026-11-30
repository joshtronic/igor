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

# Defensive flags for every git the harness runs in its own repos.
_GIT_SAFE=(-c core.fsmonitor=false -c core.hooksPath=/dev/null -c commit.gpgsign=false)

# _git_ident -- bot identity flags, one per line.
_git_ident() {
  printf '%s\n' -c "user.name=${IGOR_GIT_NAME:-igor}" -c "user.email=${IGOR_GIT_EMAIL:-igor@localhost}"
}

# _git_authed REPO CMD... -- run CMD with a per-call token handed over via
# GIT_ASKPASS and a mode-600 temp file; the file is removed on every path.
_git_authed() {
  local repo="$1" tf tok rc
  shift
  tok=$(github_token "$repo") || return 1
  tf=$(umask 077; mktemp "${TMPDIR:-/tmp}/igor-git-token.XXXXXX") || return 1
  # shellcheck disable=SC2064
  trap "command rm -f '$tf'" EXIT INT TERM HUP
  chmod 600 "$tf"
  printf '%s\n' "$tok" > "$tf"
  tok=""
  env "GIT_ASKPASS=$_GIT_LIB_DIR/git-askpass.sh" "IGOR_GIT_TOKEN_FILE=$tf" \
      GIT_TERMINAL_PROMPT=0 "$@"
  rc=$?
  command rm -f "$tf"
  trap - EXIT INT TERM HUP
  return "$rc"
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
    git "${_GIT_SAFE[@]}" init -q --bare "$m" || return 1
    git "${_GIT_SAFE[@]}" -C "$m" remote add origin "$base$repo" || return 1
  fi
  _git_authed "$repo" git "${_GIT_SAFE[@]}" -C "$m" fetch -q --prune --no-tags origin \
    '+refs/heads/*:refs/remotes/origin/*' || return 1
  while read -r b sha; do
    [ -n "$b" ] || continue
    cur=$(git "${_GIT_SAFE[@]}" -C "$m" rev-parse -q --verify "refs/heads/$b" 2>/dev/null || true)
    if [ -z "$cur" ] || git "${_GIT_SAFE[@]}" -C "$m" merge-base --is-ancestor "$cur" "$sha" 2>/dev/null; then
      git "${_GIT_SAFE[@]}" -C "$m" update-ref "refs/heads/$b" "$sha" || return 1
    fi
  done < <(git "${_GIT_SAFE[@]}" -C "$m" for-each-ref --format='%(refname:strip=3) %(objectname)' refs/remotes/origin)
  printf '%s\n' "$m"
}

# git_fresh_clone MIRROR REF DIR -- detached checkout of REF in a new clone
# with the bot identity and no remotes.
git_fresh_clone() {
  local m="$1" ref="$2" dir="$3" sha
  sha=$(git "${_GIT_SAFE[@]}" -C "$m" rev-parse -q --verify "refs/heads/$ref^{commit}" 2>/dev/null \
     || git "${_GIT_SAFE[@]}" -C "$m" rev-parse -q --verify "$ref^{commit}" 2>/dev/null) \
     || { echo "unknown ref: $ref" >&2; return 1; }
  git "${_GIT_SAFE[@]}" clone -q --no-hardlinks --no-checkout "$m" "$dir" || return 1
  git "${_GIT_SAFE[@]}" -C "$dir" cat-file -e "$sha^{commit}" 2>/dev/null \
    || git "${_GIT_SAFE[@]}" -C "$dir" fetch -q "$m" "$sha" || return 1
  git "${_GIT_SAFE[@]}" -C "$dir" checkout -q --detach "$sha" || return 1
  git "${_GIT_SAFE[@]}" -C "$dir" remote remove origin || return 1
  git -C "$dir" config user.name "${IGOR_GIT_NAME:-igor}"
  git -C "$dir" config user.email "${IGOR_GIT_EMAIL:-igor@localhost}"
}

# git_bundle_import MIRROR BUNDLE BRANCH BASE_SHA -- import an agent's
# bundle (data only) as refs/heads/BRANCH; echo the new head. Refuses a
# bundle that fails verification or does not descend from BASE_SHA.
git_bundle_import() {
  local m="$1" bundle="$2" branch="$3" base="$4" tmp head
  [[ "$branch" =~ ^[A-Za-z0-9._/-]+$ ]] && [[ "$branch" != -* ]] || { echo "bad branch: $branch" >&2; return 1; }
  [[ "$base" =~ ^[0-9a-f]{40,64}$ ]] || { echo "bad base sha" >&2; return 1; }
  git "${_GIT_SAFE[@]}" -C "$m" cat-file -e "$base^{commit}" 2>/dev/null \
    || { echo "base $base not in mirror" >&2; return 1; }
  git "${_GIT_SAFE[@]}" -C "$m" bundle verify "$bundle" >/dev/null 2>&1 \
    || { echo "bundle failed verification" >&2; return 1; }
  tmp="refs/igor/import/$$"
  git "${_GIT_SAFE[@]}" -c transfer.fsckObjects=true -C "$m" fetch -q --no-tags --no-write-fetch-head \
      "$bundle" "+HEAD:$tmp" >/dev/null 2>&1 \
    || { echo "bundle fetch failed" >&2; return 1; }
  head=$(git "${_GIT_SAFE[@]}" -C "$m" rev-parse "$tmp^{commit}") || return 1
  if ! git "${_GIT_SAFE[@]}" -C "$m" merge-base --is-ancestor "$base" "$head"; then
    git "${_GIT_SAFE[@]}" -C "$m" update-ref -d "$tmp"
    echo "bundle is not based on $base" >&2; return 1
  fi
  git "${_GIT_SAFE[@]}" -C "$m" update-ref "refs/heads/$branch" "$head" || return 1
  git "${_GIT_SAFE[@]}" -C "$m" update-ref -d "$tmp"
  printf '%s\n' "$head"
}

# git_coauthor MIRROR BRANCH BASE_SHA -- add the operator Co-authored-by
# trailer to every commit in BASE..BRANCH that lacks it, in a temporary
# harness-owned worktree with hooks off; echo the new head.
git_coauthor() {
  local m="$1" branch="$2" base="$3" wt head id=() rc=0
  [ -n "${IGOR_OPERATOR_COAUTHOR:-}" ] || { echo "IGOR_OPERATOR_COAUTHOR is not set" >&2; return 1; }
  [[ "$IGOR_OPERATOR_COAUTHOR" != *$'\n'* ]] || { echo "bad IGOR_OPERATOR_COAUTHOR" >&2; return 1; }
  mapfile -t id < <(_git_ident)
  wt=$(mktemp -d "${TMPDIR:-/tmp}/igor-coauthor.XXXXXX") || return 1
  # shellcheck disable=SC2016  # $IGOR_OPERATOR_COAUTHOR expands in the exec shell
  if git "${_GIT_SAFE[@]}" "${id[@]}" -C "$m" worktree add -q --detach "$wt/w" "refs/heads/$branch" \
     && IGOR_OPERATOR_COAUTHOR="$IGOR_OPERATOR_COAUTHOR" \
        git "${_GIT_SAFE[@]}" "${id[@]}" -C "$wt/w" rebase -q \
          --exec 'git log -1 --format=%B | grep -qixF -- "Co-authored-by: $IGOR_OPERATOR_COAUTHOR" || git commit -q --amend --no-edit --trailer "Co-authored-by: $IGOR_OPERATOR_COAUTHOR"' \
          "$base" >/dev/null 2>&1; then
    head=$(git "${_GIT_SAFE[@]}" -C "$wt/w" rev-parse HEAD) \
      && git "${_GIT_SAFE[@]}" -C "$m" update-ref "refs/heads/$branch" "$head" || rc=1
  else
    rc=1
  fi
  git "${_GIT_SAFE[@]}" -C "$m" worktree remove --force "$wt/w" >/dev/null 2>&1 || true
  git "${_GIT_SAFE[@]}" -C "$m" worktree prune >/dev/null 2>&1 || true
  command rm -rf "$wt"
  [ "$rc" -eq 0 ] || { echo "co-author rewrite failed" >&2; return 1; }
  printf '%s\n' "$head"
}

# git_push MIRROR BRANCH -- plain fast-forward push. Never forces; rework
# lands as new commits, so a rejected push is a real error.
git_push() {
  local m="$1" branch="$2" repo
  repo=$(_git_mirror_repo "$m")
  _git_authed "$repo" git "${_GIT_SAFE[@]}" -C "$m" push -q origin "refs/heads/$branch:refs/heads/$branch"
}

# git_diff_stat MIRROR BASE HEAD -- echo "FILES LINES" (added+deleted).
git_diff_stat() {
  git "${_GIT_SAFE[@]}" -C "$1" diff --numstat "$2" "$3" \
    | awk '{ f++; if ($1 != "-") l += $1 + $2 } END { printf "%d %d\n", f, l }'
}
