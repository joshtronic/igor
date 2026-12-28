import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo, withOrigin } from '../testing/index.ts';
import { keepFiles } from './evidence-branch.ts';

function fileWith(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), 'igor-kept-')), 'shot.png');
  writeFileSync(file, text);
  return file;
}

function remoteHead(repo: string): string {
  return git(repo, 'ls-remote', 'origin', 'igor/evidence').split('\t')[0] ?? '';
}

test('files are kept on the evidence branch once, then added to', () => {
  const repo = withOrigin(scratchRepo());
  const first = [
    {
      from: fileWith('one'),
      path: '1/abc/after/1.png',
    },
  ];
  const kept = keepFiles(repo, first);
  expect(kept.ok).toBe(true);
  expect(remoteHead(repo)).toBe(kept.out);
  expect(keepFiles(repo, first).out).toBe(kept.out);
  const more = keepFiles(repo, [
    {
      from: fileWith('two'),
      path: '2/def/after/1.png',
    },
  ]);
  expect(more.out).not.toBe(kept.out);
  git(repo, 'fetch', '-q', 'origin', 'igor/evidence');
  expect(git(repo, 'show', 'FETCH_HEAD:1/abc/after/1.png')).toBe('one');
  expect(git(repo, 'show', 'FETCH_HEAD:2/def/after/1.png')).toBe('two');
  expect(git(repo, 'rev-parse', 'FETCH_HEAD^')).toBe(kept.out);
});

test('a push the remote refuses is reported', () => {
  const repo = scratchRepo();
  const refused = keepFiles(repo, [
    {
      from: fileWith('one'),
      path: '1/abc/after/1.png',
    },
  ]);
  expect(refused.ok).toBe(false);
});
