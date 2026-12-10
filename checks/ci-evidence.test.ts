import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import { ciEvidence } from './ci-evidence.ts';

function fakeGh(sha: string, runs: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-ci-gh-'));
  const bin = join(dir, 'gh');
  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      `case "$*" in "run list --commit ${sha} "*)`,
      `  printf '${runs}'; exit 0;;`,
      'esac',
      'if [ "$1 $2" = "run download" ]; then',
      '  while [ $# -gt 0 ]; do [ "$1" = -D ] && out=$2; shift; done',
      '  printf "## Evidence\\n\\nFrom CI.\\n" > "$out/evidence.md"',
      '  exit 0',
      'fi',
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(bin, 0o755);
  return bin;
}

test('ci-evidence prints the evidence CI made for the commit', () => {
  const dir = scratchRepo();
  const sha = git(dir, 'rev-parse', 'HEAD');
  expect(ciEvidence(dir, 'HEAD', fakeGh(sha, '42'))).toEqual({
    code: 0,
    out: '## Evidence\n\nFrom CI.\n',
  });
});

test('ci-evidence fails when CI has no run for the commit', () => {
  const dir = scratchRepo();
  const sha = git(dir, 'rev-parse', 'HEAD');
  expect(ciEvidence(dir, 'HEAD', fakeGh(sha, ''))).toEqual({
    code: 1,
    out: `no CI run for ${sha.slice(0, 7)}`,
  });
});

test('ci-evidence fails when the run has no evidence', () => {
  const dir = scratchRepo();
  const sha = git(dir, 'rev-parse', 'HEAD');
  const gh = fakeGh(sha, '42');
  writeFileSync(gh, '#!/bin/sh\n[ "$1 $2" = "run list" ] && printf 42\n');
  expect(ciEvidence(dir, 'HEAD', gh)).toEqual({
    code: 1,
    out: 'run 42 has no evidence artifact',
  });
});

test('ci-evidence fails when the commit is unknown', () => {
  expect(ciEvidence(scratchRepo(), 'origin/gone', 'gh')).toEqual({
    code: 1,
    out: 'no commit origin/gone',
  });
});
