#!/usr/bin/env bash
# make-bare-repo.sh DIR -- build DIR/src (work repo) and DIR/bare.git, a bare
# clone that keeps refs/pull/* like a Forgejo backup:
#   PR 1: "feat: add alpha" (2 files), merged into main with a merge commit
#   PR 2: "fix: beta" (1 file), never merged
set -euo pipefail
d="$1"; mkdir -p "$d"
g() { git -C "$d/src" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }
git init -q -b main "$d/src"
echo base > "$d/src/README.md"; g add -A; g commit -qm "chore: init"
g checkout -qb pr1
echo a > "$d/src/alpha.txt"; printf 'x\ny\n' > "$d/src/beta.txt"; g add -A; g commit -qm "feat: add alpha"
g checkout -q main
echo more >> "$d/src/README.md"; g commit -qam "docs: more"
g merge -q --no-ff -m "Merge pull request 'feat: add alpha' (#1)" pr1
g checkout -qb pr2
echo b > "$d/src/beta.txt"; g commit -qam "fix: beta"
g checkout -q main
git init -q --bare -b main "$d/bare.git"
g push -q "$d/bare.git" main pr1:refs/pull/1/head pr2:refs/pull/2/head
