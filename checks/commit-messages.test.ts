import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../src/testing/index.ts';
import {
  cleanMessage,
  commitMessages,
  commitProblems,
  commitsSince,
  isMerging,
} from './commit-messages.ts';

function problems(message: string): string[] {
  return commitProblems(message).map((p) => `${p.line} ${p.message}`);
}

test('a conventional subject with a wrapped body passes', () => {
  expect(problems('feat(item): move items\n\nWhy it moves.\n')).toEqual([]);
  expect(problems('fix!: a breaking fix')).toEqual([]);
});

test('the subject needs a known type and a summary', () => {
  const want = [
    '1 subject should read type(scope): summary; types are build, chore, '
      + 'ci, docs, feat, fix, perf, refactor, revert, style, test',
  ];
  expect(problems('Added a thing')).toEqual(want);
  expect(problems('feature: a thing')).toEqual(want);
  expect(problems('feat: ')).toEqual(want);
});

test('the subject stops at 50, lowercase, no period', () => {
  expect(problems(`feat: ${'a'.repeat(45)}.`)).toEqual([
    '1 subject is 52 characters; the limit is 50',
    '1 summary ends with a period',
  ]);
  expect(problems('feat: Capital start')).toEqual([
    '1 summary starts with a capital letter',
  ]);
});

test('the body follows a blank line and wraps at 72', () => {
  const long = `${'word '.repeat(15)}end`;
  expect(problems(`feat: a thing\nno gap\n\n${long}`)).toEqual([
    '2 leave a blank line after the subject',
    `4 ${long.length} characters; body lines stop at 72`,
  ]);
});

test('co-author trailers are refused, regardless of case', () => {
  for (const trailer of [
    'Co-authored-by: Model <model@example.com>',
    'co-authored-by: Model <model@example.com>',
  ]) {
    expect(problems(`feat: a thing\n\n${trailer}`)).toEqual([
      '3 co-author attribution is not allowed',
    ]);
  }
});

test('a body line that is one long word, like a URL, may run long', () => {
  const url = `https://example.com/${'a'.repeat(80)}`;
  expect(problems(`docs: a link\n\n${url}`)).toEqual([]);
});

test('commit-messages checks unmerged commits, not merges', async () => {
  const dir = scratchRepo();
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'checkout', '-q', '-b', 'side');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix: a good one');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'Bad subject');
  git(dir, 'merge', '-q', '--no-ff', '--no-edit', 'side');
  const found = await commitMessages.run(dir);
  expect(found.map((f) => `${f.line} ${f.message}`)).toEqual([
    expect.stringMatching(/^1 subject should read/),
  ]);
  expect(found[0]?.file).toMatch(/^commit [0-9a-f]{7,}$/);
});

test('commit-messages fails without origin/main to compare to', async () => {
  const found = await commitMessages.run(scratchRepo());
  expect(found.map((f) => f.message)).toEqual([
    'no origin/main to compare commits against',
  ]);
});

test('commit-messages skips a folder that is not the repo root', async () => {
  const dir = join(scratchRepo(), 'sub');
  mkdirSync(dir);
  expect(await commitMessages.run(dir)).toEqual([]);
});

test('commitsSince checks the range after a given commit', () => {
  const dir = scratchRepo();
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix: Capital');
  const found = commitsSince(dir, base);
  expect(found.map((f) => f.message)).toEqual([
    'summary starts with a capital letter',
  ]);
  expect(commitsSince(dir, 'nope').map((f) => f.message)).toEqual([
    'no nope to compare commits against',
  ]);
});

test('cleanMessage drops comments and all past the scissors', () => {
  const scissors = '# ------------------------ >8 ------------------------';
  const raw = `feat: a thing\n# a comment\n\nbody\n${scissors}\ndiff --git`;
  expect(cleanMessage(raw)).toBe('feat: a thing\n\nbody');
});

test('isMerging is true only while a merge waits to be committed', () => {
  const dir = scratchRepo();
  git(dir, 'checkout', '-q', '-b', 'side');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix: a side commit');
  git(dir, 'checkout', '-q', 'main');
  expect(isMerging(dir)).toBe(false);
  git(dir, 'merge', '-q', '--no-ff', '--no-commit', 'side');
  expect(isMerging(dir)).toBe(true);
});
