#!/usr/bin/env bash
# lib/mine.sh -- turn git history (Forgejo-era bare backups keep refs/pull/*)
# into exam cases. Only merged PRs become cases.

# _mine_default_branch GITDIR
_mine_default_branch() {
  local b
  b=$(git -C "$1" symbolic-ref -q --short HEAD 2>/dev/null || true)
  for c in "$b" main master; do
    [ -n "$c" ] && git -C "$1" rev-parse -q --verify "refs/heads/$c" >/dev/null && { echo "$c"; return; }
  done
  die "no default branch found in $1"
}

# mine_prs GITDIR NAME -- one JSON line per merged refs/pull/<n>/head.
mine_prs() {
  local dir="$1" name="$2" def ref n head merge base files stat skipped=0
  def=$(_mine_default_branch "$dir")
  while read -r ref; do
    n=$(cut -d/ -f3 <<<"$ref"); head=$(git -C "$dir" rev-parse "$ref")
    if ! git -C "$dir" merge-base --is-ancestor "$head" "$def"; then
      skipped=$((skipped + 1)); continue
    fi
    merge=""
    local m
    for m in $(git -C "$dir" rev-list --merges --ancestry-path --reverse "$head..$def"); do
      if [ "$(git -C "$dir" rev-parse "$m^2" 2>/dev/null)" = "$head" ]; then merge="$m"; break; fi
    done
    if [ -n "$merge" ]; then
      base=$(git -C "$dir" merge-base "$head" "$merge^1")
    else
      base=$(git -C "$dir" rev-parse -q --verify "$head^1" || true)
    fi
    files=$(git -C "$dir" diff --name-only "${base:-$head^}" "$head" | jq -R . | jq -sc .)
    stat=$(git -C "$dir" diff --shortstat "${base:-$head^}" "$head" | awk '
      { f=0; a=0; d=0
        for (i = 1; i <= NF; i++) {
          if ($(i+1) ~ /^files?$/) f = $i
          if ($(i+1) ~ /^insertions?/) a = $i
          if ($(i+1) ~ /^deletions?/) d = $i }
        printf "+%d -%d in %d files", a, d, f }')
    jq -nc --arg id "$name#$n" --arg repo "$name" --argjson pr "$n" --arg head "$head" \
      --arg base "$base" --arg merge "$merge" --arg subject "$(git -C "$dir" log -1 --format=%s "$head")" \
      --argjson files "$files" --arg diffstat "$stat" \
      '{id:$id, repo:$repo, pr:$pr, head:$head, base:(if $base=="" then null else $base end),
        merge:(if $merge=="" then null else $merge end), subject:$subject, files:$files, diffstat:$diffstat}'
  done < <(git -C "$dir" for-each-ref --format='%(refname)' 'refs/pull/*/head' | sort -t/ -k3,3n)
  log "mined $name: skipped $skipped unmerged"
}

# mine_into GITDIR NAME SUITE_DIR -- append eval-format cases not already present.
# State carries what a judge may see; shas live under "source" (no leakage).
mine_into() {
  local dir="$1" name="$2" suite="$3" have
  mkdir -p "$suite"; touch "$suite/cases.jsonl"
  have=$(jq -sc '[.[].id]' "$suite/cases.jsonl")
  mine_prs "$dir" "$name" | jq -c --argjson have "$have" '
    select(.id as $i | $have | index($i) | not)
    | {id, state: {repo, subject, files, diffstat}, source: {pr, head, base, merge}}' >> "$suite/cases.jsonl"
}

cmd_mine() {
  [ "${1:-}" = prs ] || die "usage: igor mine prs <git-dir> <name> [--into <suite>]"
  local dir="${2:?git dir}" name="${3:?name}"
  if [ "${4:-}" = --into ]; then
    mine_into "$dir" "$name" "$(eval_suite_dir "${5:?suite}" 2>/dev/null || echo "${IGOR_ROOT}/evals/$5")"
  else
    mine_prs "$dir" "$name"
  fi
}
