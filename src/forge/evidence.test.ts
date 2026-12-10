import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, scratchRepo, withOrigin } from '../testing/index.ts';
import type { BodyRequest } from './index.ts';
import { evidenceBody } from './index.ts';

function repoWithTool(): string {
  const repo = scratchRepo();
  writeFileSync(join(repo, 'ev.sh'), 'echo "## Evidence $1..$2 from main"\n');
  git(repo, 'add', 'ev.sh');
  git(repo, 'commit', '-q', '-m', 'chore: tool');
  withOrigin(repo);
  git(repo, 'switch', '-q', '-c', 'topic');
  writeFileSync(join(repo, 'ev.sh'), 'echo "## Evidence the branch wrote"\n');
  git(repo, 'commit', '-q', '-am', 'feat: rewrite the tool');
  git(repo, 'push', '-q', 'origin', 'topic');
  return repo;
}

const cmds = {
  bodyCheck: [
    'sh',
    '-c',
    'grep -q "CI passed" "$0" && test "$1" = abc1234',
    '{file}',
    '{sha}',
  ],
  evidence: [
    'sh',
    'ev.sh',
    '{base}',
    '{head}',
  ],
};

function request(repo: string, ci: string): BodyRequest {
  return {
    ci,
    repo,
    base: 'main',
    head: 'topic',
    intro: 'What this does.',
    scratch: mkdtempSync(join(tmpdir(), 'igor-body-')),
    sha: 'abc1234',
    tooling: 'main',
  };
}

test('the body is the intro, the evidence and the CI line', () => {
  const done = evidenceBody(cmds, request(repoWithTool(), 'CI passed'));
  expect(done).toEqual({
    body: [
      'What this does.',
      '',
      '## Evidence origin/main..origin/topic from main',
      '',
      'CI passed',
      '',
    ].join('\n'),
    ok: true,
  });
});

test('a body the check refuses is not published', () => {
  const done = evidenceBody(cmds, request(repoWithTool(), 'CI failed'));
  expect(done.ok).toBe(false);
});

test('an evidence command that fails says so', () => {
  const done = evidenceBody(
    {
      ...cmds,
      evidence: [
        'sh',
        '-c',
        'echo broken >&2; exit 3',
      ],
    },
    request(repoWithTool(), 'CI passed'),
  );
  expect(done).toEqual({
    ok: false,
    out: 'the evidence command failed (exit 3): broken',
  });
});
