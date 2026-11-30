#!/usr/bin/env bash
# shellcheck disable=SC2016,SC2034  # jq filters go through a wrapper; GITHUB_STATUS is read by the forge adapter
# tests/fakes/github.bash -- a fake GitHub for the spine tests. Source it AFTER
# lib/git.sh: it replaces github_token and github_api_to (the HTTP seam), so the
# real forge adapter functions run against it. State lives in $FAKE_GH (JSON
# files); git lives in a real bare remote at $FAKE_GH_REMOTE, so merges, pushes
# and `mergeable` are computed by git itself.
#
# Set up with gh_init OWNER/REPO. Helpers: gh_issue, gh_review, gh_inline,
# gh_human_comment, gh_comments, gh_remote_commit, gh_head, gh_log.
# FAKE_GH_BOT is the App's login; IGOR_OPERATOR_LOGIN is "op". FAKE_GH_REJECT_PR=1
# makes PR creation answer 422; FAKE_GH_MERGE_FAIL=1 makes the merge answer 405.

FAKE_GH_BOT="igor-test[bot]"
_FGH_GIT=(git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false)

github_token() { echo FAKE-TOKEN; }

# gh_init OWNER/REPO [IGOR_CONFIG_TEXT] -- the fake forge plus a bare remote
# with main (README and .igor/config).
gh_init() {
  FAKE_GH_REPO="$1"
  FAKE_GH="$BATS_TEST_TMPDIR/gh"
  FAKE_GH_REMOTE="$BATS_TEST_TMPDIR/remote/$1"
  export FAKE_GH FAKE_GH_REPO FAKE_GH_REMOTE
  export IGOR_GIT_REMOTE_BASE="$BATS_TEST_TMPDIR/remote/"
  export IGOR_OPERATOR_LOGIN=op
  command rm -rf "$FAKE_GH" "$FAKE_GH_REMOTE" "$BATS_TEST_TMPDIR/seed" "$IGOR_STATE_DIR/mirrors"
  mkdir -p "$FAKE_GH"/{timeline,comments,reviews,inline,statuses}
  echo '[]' > "$FAKE_GH/issues.json"; echo '[]' > "$FAKE_GH/pulls.json"; echo 100 > "$FAKE_GH/seq"
  : > "$FAKE_GH/log"
  local seed="$BATS_TEST_TMPDIR/seed"
  git init -q --bare -b main "$FAKE_GH_REMOTE"
  git init -q -b main "$seed"
  echo base > "$seed/README.md"
  mkdir -p "$seed/.igor"
  printf '%s\n' "${2:-TEST_CMD=test -f hello.txt
DEPLOY_CMD=true
LIVE_SHA_CMD=git -C $BATS_TEST_TMPDIR/live rev-parse HEAD
VERIFY_CMD=true}" > "$seed/.igor/config"
  "${_FGH_GIT[@]}" -C "$seed" add -A
  "${_FGH_GIT[@]}" -C "$seed" commit -qm "chore: init"
  git -C "$seed" push -q "$FAKE_GH_REMOTE" main
}

_gh_next() { local n; n=$(cat "$FAKE_GH/seq"); echo $((n + 1)) > "$FAKE_GH/seq"; echo "$n"; }
_gh_jq_inplace() { local f="$1"; shift; jq "$@" "$f" > "$f.tmp" && command mv -f "$f.tmp" "$f"; }

# gh_issue N TITLE [AUTHOR] [LABELER] -- an open issue labelled "igor".
gh_issue() {
  local n="$1" title="$2" author="${3:-op}" labeler="${4:-op}"
  _gh_jq_inplace "$FAKE_GH/issues.json" --argjson n "$n" --arg t "$title" --arg a "$author" \
    '. + [{number:$n, title:$t, body:"## Outcomes\n- the thing\n\n## Acceptance\n- it works\n", state:"open",
           user:{login:$a}, labels:[{name:"igor"}]}]'
  jq -n --arg l "$labeler" '[{event:"labeled", label:{name:"igor"}, actor:{login:$l}, created_at:"2026-11-29T00:00:00Z"}]' \
    > "$FAKE_GH/timeline/$n.json"
}

# gh_head BRANCH -- the remote's tip of BRANCH.
gh_head() { git -C "$FAKE_GH_REMOTE" rev-parse -q --verify "refs/heads/$1"; }

# gh_remote_commit BRANCH FILE CONTENT MSG -- commit on BRANCH in the remote
# (created from main when new), as a human would push.
gh_remote_commit() {
  local b="$1" f="$2" c="$3" m="$4" w
  w=$(mktemp -d)
  git clone -q "$FAKE_GH_REMOTE" "$w"
  if git -C "$w" rev-parse -q --verify "origin/$b" >/dev/null; then "${_FGH_GIT[@]}" -C "$w" checkout -q -B "$b" "origin/$b"
  else "${_FGH_GIT[@]}" -C "$w" checkout -q -B "$b"; fi
  mkdir -p "$(dirname "$w/$f")"; printf '%s\n' "$c" > "$w/$f"
  "${_FGH_GIT[@]}" -C "$w" add -A
  "${_FGH_GIT[@]}" -C "$w" commit -qm "$m"
  git -C "$w" push -q origin "$b"
  command rm -rf "$w"
}

# gh_review PR STATE [SHA] [BODY] -- an operator review (SHA defaults to the head).
gh_review() {
  local pr="$1" state="$2" sha="${3:-}" body="${4:-}" ref
  if [ -z "$sha" ]; then
    ref=$(jq -r --argjson n "$pr" '.[] | select(.number==$n) | .head_ref' "$FAKE_GH/pulls.json"); sha=$(gh_head "$ref")
  fi
  [ -f "$FAKE_GH/reviews/$pr.json" ] || echo '[]' > "$FAKE_GH/reviews/$pr.json"
  _gh_jq_inplace "$FAKE_GH/reviews/$pr.json" --arg s "$state" --arg c "$sha" --arg b "$body" \
    --argjson id "$(_gh_next)" '. + [{id:$id, user:{login:"op"}, state:$s, commit_id:$c, body:$b, submitted_at:(now | todate)}]'
}

# gh_inline PR PATH LINE BODY
gh_inline() {
  [ -f "$FAKE_GH/inline/$1.json" ] || echo '[]' > "$FAKE_GH/inline/$1.json"
  _gh_jq_inplace "$FAKE_GH/inline/$1.json" --arg p "$2" --arg l "$3" --arg b "$4" \
    '. + [{user:{login:"op"}, path:$p, line:(if $l=="" then null else ($l|tonumber) end), body:$b}]'
}

# gh_human_comment N BODY [LOGIN] -- a comment by someone who is not the App.
gh_human_comment() {
  [ -f "$FAKE_GH/comments/$1.json" ] || echo '[]' > "$FAKE_GH/comments/$1.json"
  _gh_jq_inplace "$FAKE_GH/comments/$1.json" --arg b "$2" --arg u "${3:-someone}" --argjson id "$(_gh_next)" \
    '. + [{id:$id, user:{login:$u}, body:$b}]'
}

# gh_comments N -- every comment body on N, separated by "====".
gh_comments() { jq -r '.[].body' "$FAKE_GH/comments/$1.json" 2>/dev/null | sed 's/^====$/==== /' || true; }
gh_comment_count() { jq 'length' "$FAKE_GH/comments/$1.json" 2>/dev/null || echo 0; }
gh_log() { cat "$FAKE_GH/log"; }
gh_pr_for() { jq -r --arg b "$1" '[.[] | select(.head_ref==$b)] | first | .number // empty' "$FAKE_GH/pulls.json"; }
gh_prs() { jq 'length' "$FAKE_GH/pulls.json"; }

# _gh_mergeable BRANCH -- true|false: does main merge cleanly with BRANCH?
_gh_mergeable() {
  if [ -n "${FAKE_GH_FORCE_UNMERGEABLE:-}" ]; then echo false; return; fi
  if git -C "$FAKE_GH_REMOTE" merge-tree --write-tree main "refs/heads/$1" >/dev/null 2>&1; then echo true; else echo false; fi
}

# _gh_pull N -- the pull as GitHub shows it.
_gh_pull() {
  local rec ref sha m=null
  rec=$(jq -c --argjson n "$1" '.[] | select(.number==$n)' "$FAKE_GH/pulls.json")
  [ -n "$rec" ] || return 1
  ref=$(jq -r .head_ref <<<"$rec"); sha=$(gh_head "$ref")
  [ "$(jq -r .state <<<"$rec")" != open ] || m=$(_gh_mergeable "$ref")
  jq -c --arg sha "$sha" --argjson m "$m" \
    '. + {head:{ref:.head_ref, sha:$sha}, base:{ref:"main"}, mergeable:$m, user:{login:.author}}' <<<"$rec"
}

_gh_merge() {
  local n="$1" ref w msha
  ref=$(jq -r --argjson n "$n" '.[] | select(.number==$n) | .head_ref' "$FAKE_GH/pulls.json")
  w=$(mktemp -d)
  git clone -q "$FAKE_GH_REMOTE" "$w"
  if ! "${_FGH_GIT[@]}" -C "$w" merge -q --no-ff -m "Merge pull request #$n" "origin/$ref" >/dev/null 2>&1; then
    command rm -rf "$w"; return 1
  fi
  git -C "$w" push -q origin main
  msha=$(git -C "$w" rev-parse HEAD); command rm -rf "$w"
  _gh_jq_inplace "$FAKE_GH/pulls.json" --argjson n "$n" --arg s "$msha" \
    'map(if .number==$n then . + {state:"closed", merged:true, merge_commit_sha:$s} else . end)'
}

_gh_out() { # _gh_out FILE STATUS -- body on stdin (runs in a pipeline's subshell: the status goes via a file)
  printf '%s' "$2" > "$FAKE_GH/laststatus"; cat > "$1"; [[ "$2" == 2* ]]
}

# github_api_to FILE METHOD PATH [BODY_FILE] -- the HTTP seam; GITHUB_STATUS is set in the caller's shell.
github_api_to() {
  local rc=0
  _fgh_route "$@" || rc=$?
  GITHUB_STATUS=$(cat "$FAKE_GH/laststatus" 2>/dev/null || echo 000)
  return "$rc"
}

_fgh_route() {
  local out="$1" method="$2" path="$3" body="${4:-}" p q="" n="" st R rec f first head
  p="${path%%\?*}"; [[ "$path" == *\?* ]] && q="${path#*\?}"
  printf '%s %s\n' "$method" "$path" >> "$FAKE_GH/log"
  R="/repos/$FAKE_GH_REPO"
  case "$method $p" in
    "GET /app") echo '{"slug":"igor-test"}' | _gh_out "$out" 200 ;;
    "GET /installation/repositories")
      if [ -n "${FAKE_GH_NOT_INSTALLED:-}" ]; then echo '{"repositories":[]}' | _gh_out "$out" 200
      else jq -n --arg r "$FAKE_GH_REPO" '{repositories:[{full_name:$r, default_branch:"main"}]}' | _gh_out "$out" 200; fi ;;
    "GET $R") jq -n --arg r "$FAKE_GH_REPO" '{full_name:$r, default_branch:"main"}' | _gh_out "$out" 200 ;;
    "GET $R/issues")
      jq -c '[.[] | select(.state=="open")]' "$FAKE_GH/issues.json" | _gh_out "$out" 200 ;;
    "GET $R/issues/"*"/timeline")
      n="${p#"$R"/issues/}"; n="${n%/timeline}"
      { cat "$FAKE_GH/timeline/$n.json" 2>/dev/null || echo '[]'; } | _gh_out "$out" 200 ;;
    "GET $R/issues/"*"/comments")
      n="${p#"$R"/issues/}"; n="${n%/comments}"
      { cat "$FAKE_GH/comments/$n.json" 2>/dev/null || echo '[]'; } | _gh_out "$out" 200 ;;
    "POST $R/issues/"*"/comments")
      n="${p#"$R"/issues/}"; n="${n%/comments}"
      [ -f "$FAKE_GH/comments/$n.json" ] || echo '[]' > "$FAKE_GH/comments/$n.json"
      _gh_jq_inplace "$FAKE_GH/comments/$n.json" --slurpfile b "$body" --argjson id "$(_gh_next)" --arg u "$FAKE_GH_BOT" \
        '. + [{id:$id, user:{login:$u}, body:$b[0].body}]'
      echo '{}' | _gh_out "$out" 201 ;;
    "PATCH $R/issues/comments/"*)
      n="${p##*/}"
      for f in "$FAKE_GH"/comments/*.json; do
        _gh_jq_inplace "$f" --slurpfile b "$body" --argjson id "$n" 'map(if .id==$id then .body=$b[0].body else . end)'
      done
      echo '{}' | _gh_out "$out" 200 ;;
    "PATCH $R/issues/"*)
      n="${p##*/}"
      _gh_jq_inplace "$FAKE_GH/issues.json" --argjson n "$n" --slurpfile b "$body" \
        'map(if .number==$n then . + {state:$b[0].state} else . end)'
      echo '{}' | _gh_out "$out" 200 ;;
    "GET $R/pulls")
      st=open; [[ "$q" == *state=all* ]] && st=all
      { echo '['; first=1
        for n in $(jq -r --arg s "$st" '.[] | select($s=="all" or .state==$s) | .number' "$FAKE_GH/pulls.json"); do
          [ "$first" = 1 ] || echo ','; first=0; _gh_pull "$n"
        done; echo ']'; } | jq -c . | _gh_out "$out" 200 ;;
    "POST $R/pulls")
      head=$(jq -r '.head' "$body"); head="${head#*:}"
      if [ -n "${FAKE_GH_REJECT_PR:-}" ]; then echo '{"message":"Validation Failed"}' | _gh_out "$out" 422; return; fi
      if ! gh_head "$head" >/dev/null; then echo '{"message":"head not found"}' | _gh_out "$out" 422; return; fi
      n=$(_gh_next)
      _gh_jq_inplace "$FAKE_GH/pulls.json" --argjson n "$n" --slurpfile b "$body" --arg a "$FAKE_GH_BOT" --arg h "$head" \
        '. + [{number:$n, title:$b[0].title, body:$b[0].body, head_ref:$h, state:"open", merged:false, author:$a}]'
      _gh_pull "$n" | _gh_out "$out" 201 ;;
    "GET $R/pulls/"*"/reviews")
      n="${p#"$R"/pulls/}"; n="${n%/reviews}"
      { cat "$FAKE_GH/reviews/$n.json" 2>/dev/null || echo '[]'; } | _gh_out "$out" 200 ;;
    "GET $R/pulls/"*"/comments")
      n="${p#"$R"/pulls/}"; n="${n%/comments}"
      { cat "$FAKE_GH/inline/$n.json" 2>/dev/null || echo '[]'; } | _gh_out "$out" 200 ;;
    "PUT $R/pulls/"*"/merge")
      n="${p#"$R"/pulls/}"; n="${n%/merge}"
      rec=$(_gh_pull "$n")
      if [ "$(jq -r .head.sha <<<"$rec")" != "$(jq -r .sha "$body")" ]; then echo '{"message":"Head branch was modified"}' | _gh_out "$out" 409; return; fi
      if [ -n "${FAKE_GH_MERGE_FAIL:-}" ] || ! _gh_merge "$n"; then echo '{"message":"not mergeable"}' | _gh_out "$out" 405; return; fi
      echo '{"merged":true}' | _gh_out "$out" 200 ;;
    "GET $R/pulls/"*)
      n="${p##*/}"
      if rec=$(_gh_pull "$n"); then echo "$rec" | _gh_out "$out" 200; else echo '{}' | _gh_out "$out" 404; fi ;;
    "GET $R/commits/"*"/status")
      n="${p#"$R"/commits/}"; n="${n%/status}"
      jq -n --slurpfile s <(cat "$FAKE_GH/statuses/$n.json" 2>/dev/null || echo '[]') '{statuses: $s[0]}' | _gh_out "$out" 200 ;;
    "POST $R/statuses/"*)
      n="${p##*/}"
      [ -f "$FAKE_GH/statuses/$n.json" ] || echo '[]' > "$FAKE_GH/statuses/$n.json"
      _gh_jq_inplace "$FAKE_GH/statuses/$n.json" --slurpfile b "$body" '. + [{context:$b[0].context, state:$b[0].state, description:$b[0].description}]'
      echo '{}' | _gh_out "$out" 201 ;;
    *) echo "{\"message\":\"fake github: no route $method $path\"}" | _gh_out "$out" 404 ;;
  esac
}

# gh_statuses SHA -- "context state" lines.
gh_statuses() { jq -r '.[] | "\(.context) \(.state)"' "$FAKE_GH/statuses/$1.json" 2>/dev/null || true; }

# gh_pr_add BRANCH BODY [AUTHOR] -- a branch with one commit and an open PR; echoes the number.
gh_pr_add() {
  local n
  gh_remote_commit "$1" "file-${1//\//-}.txt" "x" "feat: $1" >&2
  n=$(_gh_next)
  _gh_jq_inplace "$FAKE_GH/pulls.json" --argjson n "$n" --arg h "$1" --arg b "$2" --arg a "${3:-$FAKE_GH_BOT}" \
    '. + [{number:$n, title:$h, body:$b, head_ref:$h, state:"open", merged:false, author:$a}]'
  echo "$n"
}

# gh_pr_merge N -- merge the PR into main for real.
gh_pr_merge() { _gh_merge "$1"; }
