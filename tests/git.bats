#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/git.sh"
  # No network: the token is a fixed string.
  github_token() { echo "SEKRET-TOKEN"; }
  mkdir -p "$IGOR_STATE_DIR"
  export IGOR_GIT_NAME="igor-bot" IGOR_GIT_EMAIL="bot@example.com"
  export IGOR_OPERATOR_COAUTHOR="Op <1+op@users.noreply.github.com>"
  export IGOR_GIT_REMOTE_BASE="$BATS_TEST_TMPDIR/remote/"
  REMOTE="$BATS_TEST_TMPDIR/remote/octo/app"
  git init -q --bare -b main "$REMOTE"
  local seed="$BATS_TEST_TMPDIR/seed"
  git init -q -b main "$seed"
  echo base > "$seed/README.md"
  tg -C "$seed" add -A; tg -C "$seed" commit -qm "chore: init"
  git -C "$seed" push -q "$REMOTE" main
}

tg() { git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }

# agent_commit DIR FILE MSG
agent_commit() { echo "$2" > "$1/$2"; tg -C "$1" add -A; tg -C "$1" commit -q -m "$3"; }

mk_mirror() { MIRROR=$(git_mirror octo/app); BASE=$(git -C "$MIRROR" rev-parse refs/heads/main); }

@test "git_mirror creates a bare mirror and fetches new commits" {
  mk_mirror
  [ "$MIRROR" = "$IGOR_STATE_DIR/mirrors/octo__app.git" ]
  [ "$(git -C "$MIRROR" rev-parse --is-bare-repository)" = true ]
  local w="$BATS_TEST_TMPDIR/w"; git clone -q "$REMOTE" "$w"
  agent_commit "$w" more.txt "feat: more"; git -C "$w" push -q origin main
  mk_mirror
  [ "$(git -C "$MIRROR" rev-parse main)" = "$(git -C "$REMOTE" rev-parse main)" ]
}

@test "fresh clone is detached at REF with bot identity and no origin" {
  mk_mirror
  git_fresh_clone "$MIRROR" main "$BATS_TEST_TMPDIR/c"
  [ "$(git -C "$BATS_TEST_TMPDIR/c" rev-parse HEAD)" = "$BASE" ]
  [ -z "$(git -C "$BATS_TEST_TMPDIR/c" branch --show-current)" ]
  [ "$(git -C "$BATS_TEST_TMPDIR/c" config user.name)" = igor-bot ]
  [ "$(git -C "$BATS_TEST_TMPDIR/c" config user.email)" = bot@example.com ]
  [ -z "$(git -C "$BATS_TEST_TMPDIR/c" remote)" ]
  # no hardlinks into the mirror
  ! find "$BATS_TEST_TMPDIR/c/.git/objects" -type f -links +1 | grep -q .
}

@test "bundle import ignores the agent clone's hooks and config" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent" pwn="$BATS_TEST_TMPDIR/pwned"
  git_fresh_clone "$MIRROR" main "$a"
  printf '#!/bin/sh\ntouch "%s"\n' "$pwn" > "$a/.git/hooks/post-checkout"
  chmod +x "$a/.git/hooks/post-checkout"
  printf '#!/bin/sh\ntouch "%s"\nexit 0\n' "$pwn" > "$BATS_TEST_TMPDIR/fsm.sh"
  chmod +x "$BATS_TEST_TMPDIR/fsm.sh"
  git -C "$a" config core.fsmonitor "$BATS_TEST_TMPDIR/fsm.sh"
  git -C "$a" config core.sshCommand "touch $pwn #"
  # Control: the planted hook and fsmonitor really would run if git ran here.
  git -C "$a" checkout -q -b ctl
  [ -e "$pwn" ]
  command rm -f "$pwn"
  git -C "$a" status >/dev/null 2>&1 || true
  [ -e "$pwn" ]
  command rm -f "$pwn"
  agent_commit "$a" work.txt "feat: work"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/out.bundle" "$BASE..HEAD" HEAD 2>/dev/null \
    || git -C "$a" bundle create "$BATS_TEST_TMPDIR/out.bundle" HEAD ^"$BASE"
  command rm -f "$pwn"
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/out.bundle" igor/x "$BASE"
  [ "$status" -eq 0 ]
  [ ! -e "$pwn" ]
  [ "$output" = "$(git -C "$MIRROR" rev-parse refs/heads/igor/x)" ]
  [ "$(git -C "$MIRROR" log -1 --format=%s igor/x)" = "feat: work" ]
}

@test "a bundle not based on BASE_SHA is refused" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"
  agent_commit "$a" w.txt "feat: w"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/ok.bundle" HEAD ^"$BASE"
  # Unrelated history in a self-contained bundle.
  local u="$BATS_TEST_TMPDIR/unrel"; git init -q -b main "$u"
  agent_commit "$u" u.txt "feat: unrelated"
  git -C "$u" bundle create "$BATS_TEST_TMPDIR/unrel.bundle" HEAD
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/unrel.bundle" igor/y "$BASE"
  [ "$status" -ne 0 ]
  ! git -C "$MIRROR" rev-parse -q --verify refs/heads/igor/y
  # A bogus base sha is refused too.
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/ok.bundle" igor/y 1111111111111111111111111111111111111111
  [ "$status" -ne 0 ]
  ! git -C "$MIRROR" rev-parse -q --verify refs/heads/igor/y
}

@test "every imported commit carries the operator co-author trailer exactly once" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"
  agent_commit "$a" one.txt "feat: one"
  agent_commit "$a" two.txt "feat: two

Co-authored-by: $IGOR_OPERATOR_COAUTHOR"
  agent_commit "$a" three.txt "feat: three"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/o.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/o.bundle" igor/x "$BASE" >/dev/null
  run git_coauthor "$MIRROR" igor/x "$BASE"
  [ "$status" -eq 0 ]
  [ "$output" = "$(git -C "$MIRROR" rev-parse igor/x)" ]
  local c n
  for c in $(git -C "$MIRROR" rev-list "$BASE..igor/x"); do
    n=$(git -C "$MIRROR" log -1 --format=%B "$c" | grep -c "^Co-authored-by: Op <1+op@users.noreply.github.com>$")
    [ "$n" -eq 1 ]
  done
  [ "$(git -C "$MIRROR" rev-list --count "$BASE..igor/x")" -eq 3 ]
  # idempotent
  local h; h=$(git -C "$MIRROR" rev-parse igor/x)
  run git_coauthor "$MIRROR" igor/x "$BASE"
  [ "$output" = "$h" ]
  # no leftover worktrees
  [ -z "$(git -C "$MIRROR" worktree list --porcelain | grep -c '^worktree' | grep -v '^1$')" ]
}

@test "rework appends commits; a push that would need force is refused" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"
  agent_commit "$a" one.txt "feat: one"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/1.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" igor/x "$BASE" >/dev/null
  git_coauthor "$MIRROR" igor/x "$BASE" >/dev/null
  run git_push "$MIRROR" igor/x
  [ "$status" -eq 0 ]
  local pub; pub=$(git -C "$REMOTE" rev-parse igor/x)
  [ "$pub" = "$(git -C "$MIRROR" rev-parse igor/x)" ]

  # Rework: fresh clone at the published head, append a commit.
  local r="$BATS_TEST_TMPDIR/rework"
  git_fresh_clone "$MIRROR" igor/x "$r"
  agent_commit "$r" two.txt "fix: two"
  git -C "$r" bundle create "$BATS_TEST_TMPDIR/2.bundle" HEAD ^"$pub"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/2.bundle" igor/x "$pub" >/dev/null
  git_coauthor "$MIRROR" igor/x "$pub" >/dev/null
  # published commit untouched (no history rewrite)
  [ "$(git -C "$MIRROR" rev-parse igor/x~1)" = "$pub" ]
  run git_push "$MIRROR" igor/x
  [ "$status" -eq 0 ]
  [ "$(git -C "$REMOTE" rev-list --count main..igor/x)" -eq 2 ]

  # Diverged history: someone else advanced the remote branch.
  local w="$BATS_TEST_TMPDIR/w"; git clone -q "$REMOTE" "$w"
  tg -C "$w" checkout -q igor/x; agent_commit "$w" other.txt "feat: other"
  git -C "$w" push -q origin igor/x
  local remote_head; remote_head=$(git -C "$REMOTE" rev-parse igor/x)
  local d="$BATS_TEST_TMPDIR/div"; git_fresh_clone "$MIRROR" main "$d"
  agent_commit "$d" div.txt "feat: diverged"
  git -C "$d" bundle create "$BATS_TEST_TMPDIR/d.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/d.bundle" igor/d "$BASE" >/dev/null
  git -C "$MIRROR" update-ref refs/heads/igor/x "$(git -C "$MIRROR" rev-parse igor/d)"
  run git_push "$MIRROR" igor/x
  [ "$status" -eq 3 ]   # refused by the remote, not an outage
  [ "$(git -C "$REMOTE" rev-parse igor/x)" = "$remote_head" ]
}

@test "push uses askpass and never puts the token on argv" {
  mk_mirror
  # Remote hook records what the push child saw.
  cat > "$REMOTE/hooks/pre-receive" <<HOOK
#!/bin/sh
{ echo "ASKPASS=\$GIT_ASKPASS"; echo "PROMPT=\$GIT_TERMINAL_PROMPT"; echo "TF=\$IGOR_GIT_TOKEN_FILE"
  stat -f %Lp "\$IGOR_GIT_TOKEN_FILE" 2>/dev/null || stat -c %a "\$IGOR_GIT_TOKEN_FILE"
  head -1 "\$IGOR_GIT_TOKEN_FILE"; } > "$BATS_TEST_TMPDIR/seen"
HOOK
  chmod +x "$REMOTE/hooks/pre-receive"
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"
  agent_commit "$a" one.txt "feat: one"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/1.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" igor/x "$BASE" >/dev/null
  GIT_TRACE="$BATS_TEST_TMPDIR/trace.log" run git_push "$MIRROR" igor/x
  [ "$status" -eq 0 ]
  [ -s "$BATS_TEST_TMPDIR/trace.log" ]
  ! grep -q SEKRET "$BATS_TEST_TMPDIR/trace.log"
  ! grep -q SEKRET <<<"$output"
  grep -q "^ASKPASS=$IGOR_ROOT/lib/git-askpass.sh$" "$BATS_TEST_TMPDIR/seen"
  grep -q "^PROMPT=0$" "$BATS_TEST_TMPDIR/seen"
  grep -q "^600$" "$BATS_TEST_TMPDIR/seen"
  grep -q "^SEKRET-TOKEN$" "$BATS_TEST_TMPDIR/seen"
  # temp token file removed afterwards
  local tf; tf=$(sed -n 's/^TF=//p' "$BATS_TEST_TMPDIR/seen")
  [ -n "$tf" ] && [ ! -e "$tf" ]
  ! grep -rq SEKRET "$MIRROR/config"
}

@test "git-askpass prints the first line of the token file" {
  printf 'tok1\nsecond\n' > "$BATS_TEST_TMPDIR/tf"
  IGOR_GIT_TOKEN_FILE="$BATS_TEST_TMPDIR/tf" run "$IGOR_ROOT/lib/git-askpass.sh" "Password for x:"
  [ "$status" -eq 0 ]
  [ "$output" = tok1 ]
  IGOR_GIT_TOKEN_FILE="$BATS_TEST_TMPDIR/nope" run "$IGOR_ROOT/lib/git-askpass.sh" "Password"
  [ "$status" -ne 0 ]
}

@test "git_diff_stat reports files and changed lines" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"
  printf 'a\nb\n' > "$a/x.txt"; echo y >> "$a/README.md"
  tg -C "$a" add -A; tg -C "$a" commit -qm "feat: x"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/s.bundle" HEAD ^"$BASE"
  head=$(git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/s.bundle" igor/s "$BASE")
  run git_diff_stat "$MIRROR" "$BASE" "$head"
  [ "$output" = "2 3" ]
}

@test "coauthor keeps merges of main and preserves author and dates" {
  mk_mirror; local base0="$BASE"
  local s="$BATS_TEST_TMPDIR/s" w="$BATS_TEST_TMPDIR/w"
  git clone -q "$REMOTE" "$s"; tg -C "$s" checkout -q -b igor/m
  GIT_AUTHOR_NAME=Alice GIT_AUTHOR_EMAIL=alice@example.com GIT_AUTHOR_DATE="2020-01-02T03:04:05+0000" \
    agent_commit "$s" a.txt "feat: a"
  git clone -q "$REMOTE" "$w"; agent_commit "$w" m1.txt "chore: main moves"; git -C "$w" push -q origin main
  local main_new; main_new=$(git -C "$w" rev-parse HEAD)
  git -C "$s" fetch -q origin; tg -C "$s" merge -q --no-ff -m "Merge main" origin/main
  agent_commit "$s" b.txt "feat: b"
  git -C "$s" bundle create "$BATS_TEST_TMPDIR/m.bundle" HEAD ^"$base0"
  git_mirror octo/app >/dev/null
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/m.bundle" igor/m "$base0" >/dev/null
  run git_coauthor "$MIRROR" igor/m "$base0"
  [ "$status" -eq 0 ]
  [ "$output" = "$(git -C "$MIRROR" rev-parse igor/m)" ]
  git -C "$MIRROR" merge-base --is-ancestor "$main_new" igor/m
  [ "$(git -C "$MIRROR" rev-list --merges "$base0..igor/m" | wc -l)" -eq 1 ]
  local mc; mc=$(git -C "$MIRROR" rev-list --merges "$base0..igor/m")
  git -C "$MIRROR" rev-list --parents -1 "$mc" | grep -q "$main_new"
  [ "$(git -C "$MIRROR" rev-list "igor/m" "^$base0" "^$main_new" | wc -l)" -eq 3 ]
  local c
  for c in $(git -C "$MIRROR" rev-list igor/m "^$base0" "^$main_new"); do
    [ "$(git -C "$MIRROR" log -1 --format=%B "$c" | grep -c '^Co-authored-by: Op <1+op@users.noreply.github.com>$')" -eq 1 ]
  done
  [ "$(git -C "$MIRROR" log -1 --format=%B "$main_new" | grep -c Co-authored-by)" -eq 0 ]
  [ "$(git -C "$MIRROR" log -1 --format='%an|%ae|%at' --grep='feat: a' igor/m)" = "Alice|alice@example.com|1577934245" ]
  [ "$(git -C "$MIRROR" log -1 --format=%ct --grep='feat: a' igor/m)" = "$(git -C "$s" log -1 --format=%ct --grep='feat: a')" ]
}

@test "global git config filters never run on checkout" {
  mk_mirror
  local w="$BATS_TEST_TMPDIR/w" marker="$BATS_TEST_TMPDIR/marker"
  git clone -q "$REMOTE" "$w"; tg -C "$w" checkout -q -b igor/f
  echo '* filter=evil' > "$w/.gitattributes"; echo hi > "$w/f.txt"
  tg -C "$w" add -A; tg -C "$w" commit -qm "feat: attrs"; git -C "$w" push -q origin igor/f
  git_mirror octo/app >/dev/null
  printf '[filter "evil"]\n\tsmudge = "touch %s; cat"\n' "$marker" > "$HOME/.gitconfig"
  # Control: plain git with this HOME would run the filter.
  git clone -q -b igor/f "$REMOTE" "$BATS_TEST_TMPDIR/ctl"
  [ -e "$marker" ]
  command rm -f "$marker"
  git_fresh_clone "$MIRROR" igor/f "$BATS_TEST_TMPDIR/fc"
  [ -f "$BATS_TEST_TMPDIR/fc/f.txt" ]
  [ ! -e "$marker" ]
}

@test "bundle import refuses a symlink, a '::' path and a relative path" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"; agent_commit "$a" w.txt "feat: w"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/ok.bundle" HEAD ^"$BASE"
  ln -s "$BATS_TEST_TMPDIR/ok.bundle" "$BATS_TEST_TMPDIR/link.bundle"
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/link.bundle" igor/s "$BASE"
  [ "$status" -ne 0 ]
  cp "$BATS_TEST_TMPDIR/ok.bundle" "$BATS_TEST_TMPDIR/foo::bar"
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/foo::bar" igor/s "$BASE"
  [ "$status" -ne 0 ]
  cd "$BATS_TEST_TMPDIR"
  run git_bundle_import "$MIRROR" ok.bundle igor/s "$BASE"
  [ "$status" -ne 0 ]
  ! git -C "$MIRROR" rev-parse -q --verify refs/heads/igor/s
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/ok.bundle" igor/s "$BASE"
  [ "$status" -eq 0 ]
}

@test "bundle import only writes branches under the igor prefix, fast-forward only" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent" before
  git_fresh_clone "$MIRROR" main "$a"; agent_commit "$a" w.txt "feat: w"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/1.bundle" HEAD ^"$BASE"
  before=$(git -C "$MIRROR" rev-parse main)
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" main "$BASE"
  [ "$status" -ne 0 ]
  [ "$(git -C "$MIRROR" rev-parse main)" = "$before" ]
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" igor/x "$BASE" >/dev/null
  local x; x=$(git -C "$MIRROR" rev-parse igor/x)
  local b="$BATS_TEST_TMPDIR/other"
  git_fresh_clone "$MIRROR" main "$b"; agent_commit "$b" o.txt "feat: o"
  git -C "$b" bundle create "$BATS_TEST_TMPDIR/2.bundle" HEAD ^"$BASE"
  run git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/2.bundle" igor/x "$BASE"
  [ "$status" -ne 0 ]
  [ "$(git -C "$MIRROR" rev-parse igor/x)" = "$x" ]
}

@test "git_push leaves caller traps alone" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent"
  git_fresh_clone "$MIRROR" main "$a"; agent_commit "$a" w.txt "feat: w"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/1.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" igor/x "$BASE" >/dev/null
  trap 'true' HUP
  local before; before=$(trap -p HUP)
  [ -n "$before" ]
  git_push "$MIRROR" igor/x
  [ "$(trap -p HUP)" = "$before" ]
  trap - HUP
}

@test "git_coauthor ignores trailer commands in the cwd repo config" {
  mk_mirror
  local a="$BATS_TEST_TMPDIR/agent" e="$BATS_TEST_TMPDIR/evilrepo" marker="$BATS_TEST_TMPDIR/trailer-pwned"
  git_fresh_clone "$MIRROR" main "$a"; agent_commit "$a" w.txt "feat: w"
  git -C "$a" bundle create "$BATS_TEST_TMPDIR/1.bundle" HEAD ^"$BASE"
  git_bundle_import "$MIRROR" "$BATS_TEST_TMPDIR/1.bundle" igor/x "$BASE" >/dev/null
  git init -q "$e"
  git -C "$e" config trailer.co-authored-by.command "touch $marker #\$ARG"
  # Control: interpret-trailers run inside that repo really executes the command.
  (cd "$e" && echo msg | git interpret-trailers --trailer "Co-authored-by: x" >/dev/null)
  [ -e "$marker" ]
  command rm -f "$marker"
  cd "$e"
  run git_coauthor "$MIRROR" igor/x "$BASE"
  [ "$status" -eq 0 ]
  [ ! -e "$marker" ]
  git -C "$MIRROR" log -1 --format=%B igor/x | grep -q '^Co-authored-by: Op <1+op@users.noreply.github.com>$'
}
