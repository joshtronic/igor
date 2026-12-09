import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import { parseJson } from '../json/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { scratchRepo, slicingWorktree, withOrigin } from '../testing/index.ts';
import { hook } from './hook.ts';

type World = {
  itemId: number;
  repo: string;
  stateDir: string;
  store: Store;
};

function world(): World {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-hook-'));
  const store = openStore(stateDir);
  const repo = withOrigin(scratchRepo());
  const project = initProject(store, repo, [], 'github');
  return {
    repo,
    stateDir,
    store,
    itemId: createItem(store, project.id, 'Add a dark mode'),
  };
}

type Heard = {
  code: number;
  err: string;
  out: string;
};

function slicing(x: World): string {
  return slicingWorktree(x.repo, x.stateDir, x.itemId);
}

function lines(n: number): string {
  return Array.from(
    {
      length: n,
    },
    (_, i) => `line ${i}\n`,
  ).join('');
}

async function heard(x: World, kind: string, input: unknown): Promise<Heard> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await hook({
    args: [
      kind,
      '--item',
      String(x.itemId),
    ],
    env: {
      configDir: x.stateDir,
      cwd: x.repo,
      stateDir: x.stateDir,
    },
    io: {
      err: (line) => err.push(line),
      out: (line) => out.push(line),
      sleep: () => Promise.resolve(),
      stdin: () => Promise.resolve(JSON.stringify(input)),
    },
    store: x.store,
  });
  return {
    code,
    err: err.join('\n'),
    out: out.join('\n'),
  };
}

test('edit is refused past 400 lines since the last cut', async () => {
  const x = world();
  const cwd = slicing(x);
  writeFileSync(join(cwd, 'big.txt'), lines(401));
  const done = await heard(x, 'edit', {
    cwd,
  });
  expect(done.code).toBe(2);
  expect(done.err).toContain('The slice is at 401 lines, past 400.');
  writeFileSync(join(cwd, 'big.txt'), lines(400));
  expect(
    (
      await heard(x, 'edit', {
        cwd,
      })
    ).code,
  ).toBe(0);
});

test('warn speaks up past 300 lines and is quiet below', async () => {
  const x = world();
  const cwd = slicing(x);
  writeFileSync(join(cwd, 'big.txt'), lines(300));
  expect(
    await heard(x, 'warn', {
      cwd,
    }),
  ).toEqual({
    code: 0,
    err: '',
    out: '',
  });
  writeFileSync(join(cwd, 'big.txt'), lines(301));
  const said = parseJson(
    (
      await heard(x, 'warn', {
        cwd,
      })
    ).out,
    'warn',
  );
  expect(said).toMatchObject({
    decision: 'block',
  });
  expect(JSON.stringify(said)).toContain('The slice is at 301 lines.');
});

test('igor cut in Bash cuts the slice and tells the agent', async () => {
  const x = world();
  const cwd = slicing(x);
  writeFileSync(join(cwd, 'one.txt'), 'one\n');
  const done = await heard(x, 'bash', {
    cwd,
    tool_input: {
      command: 'igor cut "feat: slice one" \'The first slice.\'',
    },
  });
  expect(done).toEqual({
    code: 2,
    err: 'Cut slice 1: feat: slice one (item #2).',
    out: '',
  });
});

test('an igor cut without a title and summary gets its usage', async () => {
  const x = world();
  const done = await heard(x, 'bash', {
    cwd: slicing(x),
    tool_input: {
      command: 'igor cut',
    },
  });
  expect(done.code).toBe(2);
  expect(done.err).toBe('usage: igor cut "<title>" "<summary>"');
});

test('other Bash commands pass through', async () => {
  const x = world();
  expect(
    await heard(x, 'bash', {
      cwd: slicing(x),
      tool_input: {
        command: 'bun test',
      },
    }),
  ).toEqual({
    code: 0,
    err: '',
    out: '',
  });
});
