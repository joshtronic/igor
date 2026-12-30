import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, scratchRepo, withOrigin } from '../testing/index.ts';
import { verifiedLines, verifyGates } from './verify.ts';

function pushed(files: Record<string, string>): string {
  const repo = withOrigin(scratchRepo());
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, name)), {
      recursive: true,
    });
    writeFileSync(join(repo, name), text);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'files');
  git(repo, 'push', '-q', 'origin', 'main');
  return repo;
}

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-state-'));
}

test('gates that pass get a check mark, in role order', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  const verified = verifyGates(
    repo,
    {
      fast: 'test -n {files}',
      install: 'true',
    },
    stateDir(),
  );
  expect(verifiedLines(verified)).toEqual([
    '✅ install',
    '✅ fast',
  ]);
});

test('a passing gate shows the last lines it printed', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  const verified = verifyGates(
    repo,
    {
      lint: 'true',
      tests: 'seq 1 9',
    },
    stateDir(),
  );
  expect(verifiedLines(verified)).toEqual([
    '✅ lint',
    '✅ tests',
    '',
    'tests:',
    '5',
    '6',
    '7',
    '8',
    '9',
  ]);
});

test('a failing gate shows the end of its output', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  const verified = verifyGates(
    repo,
    {
      tests: 'echo nope; exit 3',
    },
    stateDir(),
  );
  expect(verified[0]?.ok).toBe(false);
  expect(verifiedLines(verified)).toEqual([
    '❌ tests',
    '',
    'tests:',
    'nope',
  ]);
});

test('fast runs on the last commit files, quoted', () => {
  const repo = pushed({
    'it is.txt': 'a',
  });
  const verified = verifyGates(
    repo,
    {
      fast: 'test -f {files}',
    },
    stateDir(),
  );
  expect(verifiedLines(verified)).toEqual([
    '✅ fast',
  ]);
});

test('fast is skipped when the last commit left no files', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  git(repo, 'rm', '-q', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'gone');
  git(repo, 'push', '-q', 'origin', 'main');
  const verified = verifyGates(
    repo,
    {
      fast: 'false {files}',
    },
    stateDir(),
  );
  expect(verifiedLines(verified)).toEqual([
    '– fast: no files to try',
  ]);
});

test('gates run on the default branch, not the checkout', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  git(repo, 'checkout', '-q', '-b', 'mine');
  writeFileSync(join(repo, 'b.txt'), 'b');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'mine');
  const verified = verifyGates(
    repo,
    {
      lint: 'test ! -e b.txt',
    },
    stateDir(),
  );
  expect(verified[0]?.ok).toBe(true);
});

test('the worktree is gone afterwards', () => {
  const repo = pushed({
    'a.txt': 'a',
  });
  const state = stateDir();
  verifyGates(
    repo,
    {
      lint: 'true',
    },
    state,
  );
  const left = join(state, 'verify');
  expect(existsSync(left) ? readdirSync(left) : []).toEqual([]);
  expect(git(repo, 'worktree', 'list')).not.toContain(state);
});

const findsPlanted =
  "test -z \"$(find . -name '*IgorMustFail*' -o -name 'igor-must-fail.*')\"";

function testsLog(files: Record<string, string>, tests: string): string[] {
  const [one] = verifyGates(
    pushed(files),
    {
      tests,
    },
    stateDir(),
  );
  return [
    one?.ok ? 'ok' : 'refused',
    one?.log.split('\n').at(-1) ?? '',
  ];
}

test('a tests gate that runs the tests fails on a planted test', () => {
  expect(
    testsLog(
      {
        'src/a.spec.ts': 'test',
      },
      findsPlanted,
    ),
  ).toEqual([
    'ok',
    'a failing test added at src/igor-must-fail.spec.ts made it fail, '
      + 'as it should',
  ]);
});

test('a tests gate that ignores a planted test is refused', () => {
  expect(
    testsLog(
      {
        'tests/Unit/FooTest.php': '<?php',
        'vendor/x/a.test.js': 'test',
      },
      'true',
    ),
  ).toEqual([
    'refused',
    'the tests gate still passed with a failing test added at '
      + 'tests/Unit/IgorMustFailTest.php: it does not run the tests',
  ]);
});
