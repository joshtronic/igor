import { expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { initProject } from '../project/index.ts';
import { scratchRepo, withOrigin } from '../testing/index.ts';
import type { World } from './hook-world.ts';
import { createWorld, heard, lines, slicing } from './hook-world.ts';

const group = [
  '--group',
];

function withApi(world: World): string {
  const repo = withOrigin(scratchRepo());
  const api = initProject(
    world.store,
    repo,
    {
      fast: 'grep -q served {files}',
      tests: 'true',
    },
    'github',
    {
      configDir: world.stateDir,
    },
  );
  world.store.joinGroup(api.id, 1);
  const spot = join(
    world.stateDir,
    'worktrees',
    `${world.itemId}-repo-${api.name}`,
  );
  mkdirSync(spot, {
    recursive: true,
  });
  return spot;
}

test('a build across repos is not held to the slice size', async () => {
  const world = createWorld();
  const cwd = slicing(world);
  writeFileSync(join(cwd, 'big.txt'), lines(401));
  const edit = await heard(
    world,
    'edit',
    {
      cwd,
    },
    group,
  );
  expect(edit.code).toBe(0);
  const warn = await heard(
    world,
    'warn',
    {
      cwd,
    },
    group,
  );
  expect(warn.out).toBe('');
});

test('a build across repos still keeps off the rules', async () => {
  const world = createWorld();
  const cwd = slicing(world);
  const done = await heard(
    world,
    'edit',
    {
      cwd,
      tool_input: {
        file_path: join(cwd, 'AGENTS.md'),
      },
    },
    group,
  );
  expect(done.code).toBe(2);
});

test('a build across repos cannot be cut', async () => {
  const world = createWorld();
  const done = await heard(
    world,
    'bash',
    {
      cwd: slicing(world),
      tool_input: {
        command: 'igor cut "feat: one" "The first."',
      },
    },
    group,
  );
  expect(done.code).toBe(2);
  expect(done.err).toContain("A build across repos can't be cut");
});

test("an edit in another repo runs that repo's fast gate", async () => {
  const world = createWorld({
    fast: 'false {files}',
  });
  const cwd = slicing(world);
  const spot = withApi(world);
  const file = join(spot, 'api.txt');
  writeFileSync(file, 'served\n');
  const input = {
    cwd,
    tool_input: {
      file_path: file,
    },
  };
  expect((await heard(world, 'warn', input, group)).out).toBe('');
  writeFileSync(file, 'missing\n');
  const said = parseJson(
    (await heard(world, 'warn', input, group)).out,
    'warn',
  );
  expect(JSON.stringify(said)).toContain('The fast gate failed on api.txt');
});
