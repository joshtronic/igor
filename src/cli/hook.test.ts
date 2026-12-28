import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import { parseJson } from '../json/index.ts';
import type { Gates } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { buildWorktree, scratchRepo, withOrigin } from '../testing/index.ts';
import { hook } from './hook.ts';

type World = {
  itemId: number;
  repo: string;
  stateDir: string;
  store: Store;
};

function createWorld(gates: Gates = {}): World {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-hook-'));
  const store = openStore(stateDir);
  const repo = withOrigin(scratchRepo());
  const project = initProject(store, repo, gates, 'github');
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

function slicing(world: World): string {
  return buildWorktree(world.repo, world.stateDir, world.itemId);
}

function lines(count: number): string {
  return Array.from(
    {
      length: count,
    },
    (_, i) => `line ${i}\n`,
  ).join('');
}

async function heard(
  world: World,
  kind: string,
  input: unknown,
): Promise<Heard> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await hook({
    args: [
      '--item',
      String(world.itemId),
      '--base',
      'main',
      kind,
    ],
    env: {
      configDir: world.stateDir,
      cwd: world.repo,
      stateDir: world.stateDir,
    },
    io: {
      err: (line) => err.push(line),
      out: (line) => out.push(line),
      sleep: () => Promise.resolve(),
      stdin: () => Promise.resolve(JSON.stringify(input)),
    },
    store: world.store,
  });
  return {
    code,
    err: err.join('\n'),
    out: out.join('\n'),
  };
}

test('edit is refused past 400 lines since the last cut', async () => {
  const world = createWorld();
  const cwd = slicing(world);
  writeFileSync(join(cwd, 'big.txt'), lines(401));
  const done = await heard(world, 'edit', {
    cwd,
  });
  expect(done.code).toBe(2);
  expect(done.err).toContain('The slice is at 401 lines, past 400.');
  writeFileSync(join(cwd, 'big.txt'), lines(400));
  expect(
    (
      await heard(world, 'edit', {
        cwd,
      })
    ).code,
  ).toBe(0);
});

test('warn speaks up past 300 lines and is quiet below', async () => {
  const world = createWorld();
  const cwd = slicing(world);
  writeFileSync(join(cwd, 'big.txt'), lines(300));
  expect(
    await heard(world, 'warn', {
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
      await heard(world, 'warn', {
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
  const world = createWorld();
  const cwd = slicing(world);
  writeFileSync(join(cwd, 'one.txt'), 'one\n');
  const done = await heard(world, 'bash', {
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
  const world = createWorld();
  const done = await heard(world, 'bash', {
    cwd: slicing(world),
    tool_input: {
      command: 'igor cut',
    },
  });
  expect(done.code).toBe(2);
  expect(done.err).toBe('usage: igor cut "<title>" "<summary>"');
});

test('other Bash commands pass through', async () => {
  const world = createWorld();
  expect(
    await heard(world, 'bash', {
      cwd: slicing(world),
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

test("edit refuses a build's change to the project's rules", async () => {
  const world = createWorld();
  const cwd = slicing(world);
  for (const tool of [
    {
      file_path: join(cwd, 'AGENTS.md'),
    },
    {
      path: 'docs/CLAUDE.md',
    },
  ]) {
    const done = await heard(world, 'edit', {
      cwd,
      tool_input: tool,
    });
    expect(done.code).toBe(2);
    expect(done.err).toContain("Builds can't change the project's rules");
  }
  expect(
    (
      await heard(world, 'edit', {
        cwd,
        tool_input: {
          file_path: join(cwd, 'src', 'agents.ts'),
        },
      })
    ).code,
  ).toBe(0);
});

test("warn runs the repo's fast gate on the file just written", async () => {
  const world = createWorld({
    fast: 'grep -q fine {files}',
  });
  const cwd = slicing(world);
  const file = join(cwd, 'a.txt');
  writeFileSync(file, 'fine\n');
  const quiet = await heard(world, 'warn', {
    cwd,
    tool_input: {
      file_path: file,
    },
  });
  expect(quiet.out).toBe('');
  writeFileSync(file, 'bad\n');
  const said = parseJson(
    (
      await heard(world, 'warn', {
        cwd,
        tool_input: {
          file_path: file,
        },
      })
    ).out,
    'warn',
  );
  expect(said).toMatchObject({
    decision: 'block',
    reason: expect.stringContaining('The fast gate failed on a.txt'),
  });
});
