const lockFiles = [
  String.raw`bun\.lockb?`,
  String.raw`package-lock\.json`,
  String.raw`pnpm-lock\.yaml`,
  String.raw`yarn\.lock`,
].join('|');

export function capHook(base: string, cap: number): string {
  const sum = [
    `$3 !~ /(^|\\/)(${lockFiles})$/ { s += $1 + $2 }`,
    'END { print s + 0 }',
  ].join(' ');
  return [
    'git add -A --intent-to-add . >/dev/null 2>&1;',
    `n=$(git diff --numstat ${base} | awk '${sum}');`,
    `if [ "$n" -gt ${cap} ]; then`,
    `echo "The change is at $n lines, past the ${cap}-line cap. Stop editing:`,
    'return what you have, with your surprises, and say in summary what is',
    `left." >&2; exit 2; fi`,
  ].join(' ');
}
