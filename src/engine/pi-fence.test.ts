import { expect, test } from 'bun:test';
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFence } from './pi-fence.ts';
import { scratchDir } from './spawn.ts';

const tool = process.platform === 'darwin' ? 'sandbox-exec' : 'bwrap';

test('a bash call is rewritten to run inside the fence', async () => {
  const fenced = await startFence([]);
  const input = {
    command: "echo 'hi'",
  };
  expect(
    fenced({
      input,
      toolName: 'bash',
    }),
  ).toBeUndefined();
  expect(input.command).toContain(tool);
  expect(input.command).toContain('hi');
  expect(input.command).not.toBe("echo 'hi'");
});

test('a write outside the worktree is blocked', async () => {
  const fenced = await startFence([]);
  for (const path of [
    '../elsewhere.txt',
    '/etc/hosts',
  ]) {
    expect(
      fenced({
        input: {
          path,
        },
        toolName: 'write',
      }),
    ).toMatchObject({
      block: true,
      reason: `Igor's sandbox lets you write only inside ${process.cwd()}.`,
    });
  }
});

test('a write inside the worktree goes through', async () => {
  const fenced = await startFence([]);
  for (const path of [
    'src/x.ts',
    join(process.cwd(), 'y.ts'),
    '..x/z.ts',
  ]) {
    expect(
      fenced({
        input: {
          path,
        },
        toolName: 'edit',
      }),
    ).toBeUndefined();
  }
  expect(
    fenced({
      toolName: 'read',
    }),
  ).toBeUndefined();
});

const canFence = process.platform === 'darwin' || Bun.which('bwrap') !== null;

test.skipIf(!canFence)('the rewritten command is really fenced', async () => {
  const fenced = await startFence([]);
  const outside = join(mkdtempSync(join(tmpdir(), 'igor-out-')), 'out.txt');
  const input = {
    command: [
      `echo out > '${outside}'`,
      "curl -s -o /dev/null -w '%{http_code}' http://denied.test/",
    ].join('; '),
  };
  fenced({
    input,
    toolName: 'bash',
  });
  const child = Bun.spawn(
    [
      '/bin/bash',
      '-c',
      input.command,
    ],
    {
      stderr: 'pipe',
      stdout: 'pipe',
    },
  );
  expect(await new Response(child.stdout).text()).toBe('403');
  expect(existsSync(outside)).toBe(false);
});

test('the fence removes its temp folder when pi exits', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'igor-tmp-'));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  await startFence([]);
  process.env.TMPDIR = saved;
  expect(readdirSync(temp)).toHaveLength(1);
  const onExit = process.listeners('exit').at(-1);
  process.off('exit', onExit ?? ((): undefined => undefined));
  onExit?.(0);
  expect(readdirSync(temp)).toEqual([]);
});

test('a fence on a plans folder blocks the rest of the worktree', async () => {
  const plans = mkdtempSync(join(process.cwd(), '.igor-test-plans-'));
  const fenced = await startFence([], plans);
  function write(path: string): unknown {
    return fenced({
      input: {
        path,
      },
      toolName: 'write',
    });
  }
  expect(write(join(plans, 'spec.md'))).toBeUndefined();
  expect(write('src/x.ts')).toMatchObject({
    block: true,
  });
  rmSync(plans, {
    recursive: true,
  });
});

test('a fence with other worktrees lets writes into them', async () => {
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'igor-other-')));
  const fenced = await startFence([], process.cwd(), [
    other,
  ]);
  expect(
    fenced({
      input: {
        path: join(other, 'api.ts'),
      },
      toolName: 'write',
    }),
  ).toBeUndefined();
});

test('direct file tools reject links and protected paths', async () => {
  using work = scratchDir();
  using outside = scratchDir();
  const root = realpathSync(work.path);
  const fenced = await startFence([], root);
  const file = join(outside.path, 'note');
  writeFileSync(file, 'private');
  symlinkSync(outside.path, join(root, 'linked'));
  symlinkSync(file, join(root, 'alias'));
  symlinkSync(join(outside.path, 'missing'), join(root, 'dangling'));
  linkSync(file, join(root, 'hard'));
  for (const name of [
    'linked/note',
    'linked/new',
    'alias',
    'dangling',
    'hard',
    '.git',
    '.GIT/config',
    'nested/.git/hooks/pre-commit',
    'linked/../note',
  ]) {
    for (const toolName of [
      'read',
      'write',
      'edit',
    ]) {
      expect(
        fenced({
          toolName,
          input: {
            path: `${root}/${name}`,
          },
        }),
      ).toMatchObject({
        block: true,
      });
    }
  }
});
