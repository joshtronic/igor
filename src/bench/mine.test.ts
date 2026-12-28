import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { mineTasks } from './index.ts';

function merged(
  repo: string,
  files: Record<string, string>,
  message: string,
): string {
  git(repo, 'checkout', '-q', '-b', 'topic');
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(repo, name), body);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'work');
  const head = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', '-m', message, 'topic');
  git(repo, 'branch', '-q', '-D', 'topic');
  return head;
}

test('a merged feat or fix PR with tests becomes a task', () => {
  const repo = scratchRepo();
  const base = git(repo, 'rev-parse', 'HEAD');
  const head = merged(
    repo,
    {
      'sum.test.ts': 'test\n',
      'sum.ts': 'code\n',
    },
    'feat(math): add sum (#7)\n\nAdds sum.\n\n## Evidence\n\nOn `abc1234`.',
  );
  expect(mineTasks(repo)).toEqual([
    {
      base,
      head,
      number: 7,
      spec: 'feat(math): add sum\n\nAdds sum.',
      tests: [
        'sum.test.ts',
      ],
    },
  ]);
});

test('docs PRs, PRs without tests and plain commits are left out', () => {
  const repo = scratchRepo();
  merged(
    repo,
    {
      'README.md': 'read me\n',
    },
    'docs: explain (#8)',
  );
  merged(
    repo,
    {
      'lib.ts': 'code\n',
    },
    'fix: no tests (#9)',
  );
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'feat: direct (#10)');
  expect(mineTasks(repo)).toEqual([]);
});

test('the newest tasks come first, up to the count', () => {
  const repo = scratchRepo();
  for (const pr of [
    1,
    2,
    3,
  ]) {
    merged(
      repo,
      {
        [`t${pr}_test.go`]: 'test\n',
      },
      `fix: bug ${pr} (#${pr})`,
    );
  }
  expect(mineTasks(repo, 2).map((task) => task.number)).toEqual([
    3,
    2,
  ]);
});
