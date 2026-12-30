import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createItem } from '../item/index.ts';
import type { Gates } from '../project/index.ts';
import { initProject } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import { buildWorktree, scratchRepo, withOrigin } from '../testing/index.ts';
import { hook } from './hook.ts';

export type World = {
  itemId: number;
  repo: string;
  stateDir: string;
  store: Store;
};

export function createWorld(gates: Gates = {}): World {
  const stateDir = mkdtempSync(join(tmpdir(), 'igor-hook-'));
  const store = openStore(stateDir);
  const repo = withOrigin(scratchRepo());
  const project = initProject(
    store,
    repo,
    {
      tests: 'true',
      ...gates,
    },
    'github',
    {
      configDir: stateDir,
    },
  );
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

export function slicing(world: World): string {
  return buildWorktree(world.repo, world.stateDir, world.itemId);
}

export function lines(count: number): string {
  return Array.from(
    {
      length: count,
    },
    (_, i) => `line ${i}\n`,
  ).join('');
}

export async function heard(
  world: World,
  kind: string,
  input: unknown,
  extra: string[] = [],
): Promise<Heard> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await hook({
    args: [
      '--item',
      String(world.itemId),
      '--base',
      'main',
      ...extra,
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
      sleep: Bun.sleep,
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
