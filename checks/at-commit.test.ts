import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import { git, scratchRepo } from '../src/testing/index.ts';
import { evidenceAt, prePush, pushedCommits, withCommit } from './at-commit.ts';
import { fixtureGate } from './testing/gate.ts';

const zero = '0'.repeat(40);

function commit(
  dir: string,
  files: Record<string, string>,
  subject: string,
): string {
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(dir, file), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', subject);
  return git(dir, 'rev-parse', 'HEAD');
}

function pushOf(sha: string): string {
  return `refs/heads/x ${sha} refs/heads/x ${zero}\n`;
}

function checkScript(script: string): string {
  return JSON.stringify({
    scripts: {
      check: script,
    },
  });
}

test('withCommit sees the commit, not uncommitted changes', async () => {
  const dir = scratchRepo();
  commit(
    dir,
    {
      'note.txt': 'committed\n',
    },
    'feat: note',
  );
  writeFileSync(join(dir, 'note.txt'), 'uncommitted\n');
  const seen = await withCommit(dir, 'HEAD', (at) =>
    readFileSync(join(at, 'note.txt'), 'utf8'),
  );
  expect(seen).toBe('committed\n');
});

test('withCommit can check out a commit other than HEAD', async () => {
  const dir = scratchRepo();
  const old = commit(
    dir,
    {
      'note.txt': 'old\n',
    },
    'feat: old',
  );
  commit(
    dir,
    {
      'note.txt': 'new\n',
    },
    'feat: new',
  );
  const seen = await withCommit(dir, old, (at) =>
    readFileSync(join(at, 'note.txt'), 'utf8'),
  );
  expect(seen).toBe('old\n');
});

test('withCommit removes its worktree, even when the work throws', async () => {
  const dir = scratchRepo();
  let used = '';
  const failing = withCommit(dir, 'HEAD', (at) => {
    used = at;
    throw new IgorError('checks', 'boom');
  });
  expect(failing).rejects.toThrow('boom');
  await failing.catch(() => undefined);
  expect(existsSync(used)).toBe(false);
  expect(git(dir, 'worktree', 'list').split('\n')).toHaveLength(1);
});

test('withCommit brings node_modules along', async () => {
  const dir = scratchRepo();
  mkdirSync(join(dir, 'node_modules'));
  writeFileSync(join(dir, 'node_modules', 'dep.txt'), 'dep\n');
  const seen = await withCommit(dir, 'HEAD', (at) =>
    readFileSync(join(at, 'node_modules', 'dep.txt'), 'utf8'),
  );
  expect(seen).toBe('dep\n');
});

test('pushedCommits lists each pushed commit once, skipping deletes', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const stdin = [
    `refs/heads/one ${a} refs/heads/one ${zero}`,
    `refs/heads/two ${b} refs/heads/two ${a}`,
    `refs/heads/three ${a} refs/heads/three ${zero}`,
    `(delete) ${zero} refs/heads/gone ${b}`,
    '',
  ].join('\n');
  expect(pushedCommits(stdin)).toEqual([
    a,
    b,
  ]);
});

test('pre-push gates the pushed commit, not the checked-out one', async () => {
  const dir = scratchRepo();
  const good = commit(
    dir,
    {
      'ok.txt': 'ok\n',
      'package.json': checkScript('test -f ok.txt'),
    },
    'feat: good',
  );
  git(dir, 'checkout', '-q', '-b', 'bad');
  git(dir, 'rm', '-q', 'ok.txt');
  git(dir, 'commit', '-q', '-m', 'feat: bad');
  const bad = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '-q', good);
  expect(await prePush(dir, pushOf(bad), 'main')).not.toBe(0);
  expect(await prePush(dir, pushOf(good), 'main')).toBe(0);
});

test('pre-push gates the commit even when the work tree is dirty', async () => {
  const dir = scratchRepo();
  const sha = commit(
    dir,
    {
      'ok.txt': 'ok\n',
      'package.json': checkScript('test -f ok.txt'),
    },
    'feat: good',
  );
  writeFileSync(join(dir, 'package.json'), checkScript('false'));
  expect(await prePush(dir, pushOf(sha), 'main')).toBe(0);
});

test('pre-push with nothing to push passes', async () => {
  expect(await prePush(scratchRepo(), '')).toBe(0);
});

test('evidence names its commit and ignores the work tree', async () => {
  const dir = scratchRepo();
  const base = commit(
    dir,
    {
      'package.json': checkScript('test ! -f b.txt'),
    },
    'chore: package',
  );
  const head = commit(
    dir,
    {
      'a.txt': 'a\n',
    },
    'feat: a',
  );
  git(dir, 'checkout', '-q', base);
  writeFileSync(join(dir, 'b.txt'), 'uncommitted\n');
  const out = await evidenceAt(dir, base, head);
  expect(out).toStartWith(`## Evidence\n\nOn \`${head.slice(0, 7)}\`.\n\n`);
  expect(out).toContain('feat: a');
  expect(out).toContain('| `test ! -f b.txt` | ✅ |');
  expect(out).not.toContain('igor-commit-');
});

test('pre-push runs the tests the commit touches, not the suite', async () => {
  const dir = scratchRepo();
  const failing =
    "import { expect, test } from 'bun:test';\n"
    + "import { value } from './value.ts';\n"
    + "test('value', () => expect(value).toBe(2));\n";
  const broken = commit(
    dir,
    {
      'other.test.ts': failing.replace('./value.ts', './other.ts'),
      'package.json': JSON.stringify({
        scripts: {
          check: 'true && bun run test',
          test: 'exit 1',
        },
      }),
      'value.test.ts': failing,
      'value.ts': 'export const value = 1;\n',
    },
    'feat: value',
  );
  const fixed = commit(
    dir,
    {
      'value.ts': 'export const value = 2;\n',
    },
    'fix: value',
  );
  const rejected = fixtureGate(dir, pushOf(broken));
  expect(rejected.code).not.toBe(0);
  expect(rejected.out).toContain('(fail) value');
  expect(rejected.out).toContain("Cannot find module './other.ts'");
  expect(await prePush(dir, pushOf(fixed), 'main')).toBe(0);
});

function bigBranch(lines: number): [
  string,
  string,
] {
  const dir = scratchRepo();
  commit(
    dir,
    {
      'package.json': checkScript('true'),
    },
    'chore: package',
  );
  git(dir, 'switch', '-q', '-c', 'x');
  const big = `${'line\n'.repeat(lines)}`;
  return [
    dir,
    commit(
      dir,
      {
        'big.txt': big,
      },
      'feat: big',
    ),
  ];
}

test('pre-push refuses a branch over the size limit', async () => {
  const [dir, sha] = bigBranch(401);
  expect(await prePush(dir, pushOf(sha), 'main')).not.toBe(0);
});

test('pre-push refuses when the base is missing', async () => {
  const [dir, sha] = bigBranch(1);
  expect(await prePush(dir, pushOf(sha), 'gone')).not.toBe(0);
});
