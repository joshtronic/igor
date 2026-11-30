#!/usr/bin/env bash
# lib/mine.sh -- turn git history into exam cases.
#   mine prs:     one case per merged refs/pull/<n>/head (Forgejo-era backups
#                 keep these). Handles merge commits, squash merges (found by
#                 their "(#n)" subject) and fast-forwards.
#   mine commits: one case per first-parent commit, for repos without PR refs;
#                 commits a mined PR already covers are skipped.
# File lists are capped (IGOR_MINE_MAX_FILES, default 200) with files_total
# kept; git output reaches jq on stdin, never argv.

_mine_git() { git -C "$1" -c core.quotePath=false "${@:2}"; }

# _mine_default_branch GITDIR
_mine_default_branch() {
  local b c
  b=$(git -C "$1" symbolic-ref -q --short HEAD 2>/dev/null || true)
  for c in "$b" main master; do
    [ -n "$c" ] && git -C "$1" rev-parse -q --verify "refs/heads/$c" >/dev/null && { echo "$c"; return; }
  done
  die "no default branch found in $1"
}

# _mine_shortstat -- git --shortstat on stdin -> "+A -D in F files".
_mine_shortstat() {
  awk '{ for (i = 1; i <= NF; i++) {
           if ($(i+1) ~ /^files?$/) f = $i
           if ($(i+1) ~ /^insertions?/) a = $i
           if ($(i+1) ~ /^deletions?/) d = $i } }
       END { printf "+%d -%d in %d files", a, d, f }'
}

# _mine_record DIR ID REPO PR HEAD BASE MERGE SUBJECT -- one JSON case line.
# BASE empty means HEAD is a root commit.
_mine_record() {
  local dir="$1" id="$2" repo="$3" pr="$4" head="$5" base="$6" merge="$7" subject="$8" stat
  # stat is computed before the pipeline: assignments inside a pipe's left
  # side happen in a subshell.
  if [ -n "$base" ]; then
    stat=$(_mine_git "$dir" diff --shortstat "$base" "$head" | _mine_shortstat)
  else
    stat=$(_mine_git "$dir" show --format= --shortstat "$head" | _mine_shortstat)
  fi
  if [ -n "$base" ]; then
    _mine_git "$dir" diff --name-only -z "$base" "$head"
  else
    _mine_git "$dir" diff-tree --root --no-commit-id -r --name-only -z "$head"
  fi | jq -Rsc --arg id "$id" --arg repo "$repo" --arg pr "$pr" --arg head "$head" \
      --arg base "$base" --arg merge "$merge" --arg subject "$subject" --arg diffstat "$stat" \
      --argjson max "${IGOR_MINE_MAX_FILES:-200}" '
    (split("\u0000") | map(select(length > 0))) as $f
    | {id: $id, repo: $repo, pr: (if $pr == "" then null else ($pr | tonumber) end),
       head: $head, base: (if $base == "" then null else $base end),
       merge: (if $merge == "" then null else $merge end), subject: $subject,
       files: $f[:$max], files_total: ($f | length), diffstat: $diffstat}'
}

# mine_prs GITDIR NAME
mine_prs() {
  local dir="$1" name="$2" def ref n head merge base subject m c line skipped=0
  def=$(_mine_default_branch "$dir")
  declare -A heads=() squash=()
  while read -r ref; do heads[$(git -C "$dir" rev-parse "$ref")]=1; done \
    < <(git -C "$dir" for-each-ref --format='%(refname)' 'refs/pull/*/head')
  while IFS=$'\t' read -r c subject; do
    [[ "$subject" =~ \(#([0-9]+)\)$ ]] && squash[${BASH_REMATCH[1]}]="$c"
  done < <(git -C "$dir" log --first-parent --format=$'%H\t%s' "$def")

  while read -r ref; do
    n=$(cut -d/ -f3 <<<"$ref"); head=$(git -C "$dir" rev-parse "$ref")
    merge="" base="" subject=""
    if git -C "$dir" merge-base --is-ancestor "$head" "$def"; then
      for m in $(git -C "$dir" rev-list --merges --ancestry-path --reverse "$head..$def"); do
        if [ "$(git -C "$dir" rev-parse "$m^2" 2>/dev/null)" = "$head" ]; then merge="$m"; break; fi
      done
      if [ -n "$merge" ]; then
        base=$(git -C "$dir" merge-base "$head" "$merge^1")
        subject=$(git -C "$dir" log -1 --format=%s "$merge")
        if [[ "$subject" =~ ^Merge\ pull\ request\ \'(.*)\'\ \(#[0-9]+\) ]]; then subject="${BASH_REMATCH[1]}"
        else subject=$(git -C "$dir" log -1 --format=%s "$head"); fi
      else
        # Fast-forward: walk back to the previous boundary (another PR head,
        # a merge, a squash "(#n)" commit, or the root).
        subject=$(git -C "$dir" log -1 --format=%s "$head")
        while IFS=$'\t' read -r line c; do
          local -a hp; read -ra hp <<<"$line"   # sha, then its parents
          if [ -n "${heads[${hp[0]}]:-}" ] || [ "${#hp[@]}" -gt 2 ] || [[ "$c" =~ \(#[0-9]+\)$ ]]; then base="${hp[0]}"; break; fi
          [ "${#hp[@]}" -eq 1 ] && break   # reached the root without a boundary
        done < <(git -C "$dir" log --first-parent --format=$'%H %P\t%s' "$head^1" 2>/dev/null)
      fi
    elif [ -n "${squash[$n]:-}" ]; then
      merge="${squash[$n]}"; base=$(git -C "$dir" rev-parse -q --verify "$merge^1" || true)
      subject=$(git -C "$dir" log -1 --format=%s "$merge"); subject="${subject% (#"$n")}"
      head="$merge"
    else
      skipped=$((skipped + 1)); continue
    fi
    _mine_record "$dir" "$name#$n" "$name" "$n" "$head" "$base" "$merge" "$subject"
  done < <(git -C "$dir" for-each-ref --format='%(refname)' 'refs/pull/*/head' | sort -t/ -k3,3n)
  log "mined $name: skipped $skipped unmerged"
}

# mine_commits GITDIR NAME
mine_commits() {
  local dir="$1" name="$2" def c parent rec
  def=$(_mine_default_branch "$dir")
  declare -A covered=()
  if [ -n "$(git -C "$dir" for-each-ref 'refs/pull/*/head')" ]; then
    while IFS= read -r rec; do
      local h b m
      h=$(jq -r .head <<<"$rec"); b=$(jq -r '.base // empty' <<<"$rec"); m=$(jq -r '.merge // empty' <<<"$rec")
      [ -n "$m" ] && covered[$m]=1
      covered[$h]=1
      if [ -n "$b" ]; then
        for c in $(git -C "$dir" rev-list "$b..$h"); do covered[$c]=1; done
      fi
    done < <(mine_prs "$dir" "$name" 2>/dev/null)
  fi
  while read -r c; do
    [ -n "${covered[$c]:-}" ] && continue
    parent=$(git -C "$dir" rev-parse -q --verify "$c^1" || true)
    _mine_record "$dir" "$name@${c:0:12}" "$name" "" "$c" "$parent" "" "$(git -C "$dir" log -1 --format=%s "$c")"
  done < <(git -C "$dir" rev-list --first-parent --reverse "$def")
}

# mine_into MODE GITDIR NAME SUITE_DATA_DIR -- append eval-format cases not
# already present (MODE: prs | commits). State is what a judge may see; shas
# live under "source" (no leakage).
mine_into() {
  local mode="$1" dir="$2" name="$3" suite="$4" have
  mkdir -p "$suite"; touch "$suite/cases.jsonl"
  have=$(jq -sc '[.[].id]' "$suite/cases.jsonl")
  "mine_$mode" "$dir" "$name" | jq -c --argjson have "$have" '
    select(.id as $i | $have | index($i) | not)
    | {id, state: {repo, subject, files, files_total, diffstat}, source: {pr, head, base, merge}}' >> "$suite/cases.jsonl"
}

cmd_mine() {
  local mode="${1:-}"
  if [ "$mode" = exam ]; then mine_exam "${2:?usage: igor mine exam <owner/name>}"; return; fi
  case "$mode" in prs|commits) ;; *) die "usage: igor mine prs|commits <git-dir> <name> [--into <suite>] | igor mine exam <owner/name>" ;; esac
  local dir="${2:?git dir}" name="${3:?name}"
  if [ "${4:-}" = --into ]; then
    mine_into "$mode" "$dir" "$name" "$(eval_data_dir "$(eval_suite_dir "${5:?suite}")")"
  else
    "mine_$mode" "$dir" "$name"
  fi
}

# mine_exam REPO [OUT_DIR] -- cases from merged PRs that touched tests/, for
# the engineer exam. REPO is owner/name; history comes from the git mirror,
# title and body from the GitHub API (the merge commit message when it is
# unreachable). Data is private: OUT_DIR defaults to
# $IGOR_EVAL_DATA_DIR/engineer and an unset data dir fails closed. Writes
# idents.jsonl (identifiers the PR's own change introduced, for the leak
# scan) BEFORE cases.jsonl, then labels.jsonl; anything missing for an
# already-mined PR is backfilled. Each PR's change is the merge commit's own
# (first parent -> merge), so a branch that went stale never drags sibling
# PRs' changes in.
mine_exam() {
  local repo="$1" out dflt m def c parents subj n base ref
  dflt=$(eval_data_dir engineer) || return 1
  out="${2:-$dflt}"
  m=$(git_mirror "$repo") || return 1
  def=$(_mine_default_branch "$m")
  mkdir -p "$out"; touch "$out/cases.jsonl" "$out/labels.jsonl" "$out/idents.jsonl"
  declare -F github_api_to >/dev/null || source "${IGOR_ROOT:-$(igor_root)}/lib/adapters/forge/github.sh"
  local tmp; tmp=$(mktemp -d) || return 1
  local hc hi hl
  hc=$(jq -sc '[.[].id]' "$out/cases.jsonl"); hi=$(jq -sc '[.[].id]' "$out/idents.jsonl")
  hl=$(jq -sc '[.[].id]' "$out/labels.jsonl")
  local -a p
  while IFS=$'\t' read -r c parents subj; do
    read -ra p <<<"$parents"
    [ "${#p[@]}" -eq 2 ] || continue
    if [[ "$subj" =~ \(#([0-9]+)\) ]]; then n="${BASH_REMATCH[1]}"
    elif [[ "$subj" =~ ^Merge\ pull\ request\ \#([0-9]+) ]]; then n="${BASH_REMATCH[1]}"
    else continue; fi
    base="${p[0]}" ref="${p[1]}"
    local id="$repo#$n" has_c=0 has_i=0 has_l=0
    jq -e --arg i "$id" 'index($i)' <<<"$hc" >/dev/null && has_c=1
    jq -e --arg i "$id" 'index($i)' <<<"$hi" >/dev/null && has_i=1
    jq -e --arg i "$id" 'index($i)' <<<"$hl" >/dev/null && has_l=1
    [ $((has_c + has_i + has_l)) -eq 3 ] && continue
    local held deleted files lines
    held=$(_git -C "$m" diff --name-only -z --diff-filter=d "$base" "$c" | jq -Rsc '
      split("\u0000") | map(select(startswith("tests/")))')
    [ "$held" != "[]" ] || continue
    if [ "$has_i" -eq 0 ]; then
      _git -C "$m" diff "$base" "$c" | exam_idents_extract \
        | jq -Rsc --arg id "$id" '{id: $id, idents: (split("\n") | map(select(length > 0)))}' >> "$out/idents.jsonl"
    fi
    if [ "$has_c" -eq 0 ]; then
      deleted=$(_git -C "$m" diff --name-only -z --diff-filter=D "$base" "$c" | jq -Rsc '
        split("\u0000") | map(select(startswith("tests/")))')
      read -r files lines < <(_git -C "$m" diff --numstat "$base" "$c" \
        | awk '{ n++; if ($1 != "-") l += $1; if ($2 != "-") l += $2 } END { print n + 0, l + 0 }')
      _mine_exam_ticket "$repo" "$n" "$m" "$c" "$tmp"
      jq -nc --arg id "$id" --arg repo "$repo" --arg base "$base" --arg ref "$ref" \
        --rawfile title "$tmp/title" --rawfile body "$tmp/body" --argjson held "$held" \
        --argjson deleted "$deleted" --argjson files "$files" --argjson lines "$lines" '
        {id: $id, repo: $repo, base_sha: $base, ref_sha: $ref,
         pr_text: ("# " + ($title | rtrimstr("\n")) + "\n\n" + ($body | rtrimstr("\n"))),
         held_back: $held, deleted_tests: $deleted, ref_files: $files, ref_lines: $lines, size: null}' >> "$out/cases.jsonl"
    fi
    if [ "$has_l" -eq 0 ]; then
      jq -nc --arg id "$id" --arg split "$(label_split "$id")" \
        '{id: $id, split: $split, labeler: "mined", answer: "pass"}' >> "$out/labels.jsonl"
    fi
  done < <(_git -C "$m" log --first-parent --merges --reverse --format=$'%H\t%P\t%s' "$def")
  command rm -rf "$tmp"
  log "mined $repo: $(wc -l < "$out/cases.jsonl" | tr -d ' ') exam cases"
}

# _mine_exam_ticket REPO N MIRROR MERGE TMP -- PR title and body into
# TMP/title and TMP/body: from the forge, else the merge commit message.
_mine_exam_ticket() {
  local repo="$1" n="$2" m="$3" c="$4" tmp="$5" msg
  if github_api_to "$tmp/pr.json" GET "/repos/$repo/pulls/$n" 2>/dev/null \
     && jq -e '.title | strings | length > 0' "$tmp/pr.json" >/dev/null 2>&1; then
    jq -r '.title' "$tmp/pr.json" > "$tmp/title"
    jq -r '.body // ""' "$tmp/pr.json" > "$tmp/body"
    return 0
  fi
  _git -C "$m" log -1 --format=%B "$c" > "$tmp/msg"
  head -n1 "$tmp/msg" > "$tmp/title"
  tail -n +2 "$tmp/msg" | sed '/./,$!d' > "$tmp/body"
  # "Merge pull request #N from x/y" carries the real title as its body's first line.
  if [[ "$(cat "$tmp/title")" == "Merge pull request"* ]] && [ -s "$tmp/body" ]; then
    msg=$(head -n1 "$tmp/body")
    printf '%s\n' "$msg" > "$tmp/title"
    tail -n +2 "$tmp/body" | sed '/./,$!d' > "$tmp/body.2"; command mv "$tmp/body.2" "$tmp/body"
  fi
}
