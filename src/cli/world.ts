import { expect } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { move, settle } from '../item/index.ts';
import { openStore } from '../store/index.ts';
import { fakeGh, git, scratchRepo, withOrigin } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Detach } from './background.ts';
import type { Env, Io } from './commands.ts';
import { runCommand } from './commands.ts';
import type { Start } from './supervise.ts';

export type Run = {
  code: number;
  err: string;
  out: string;
};

export type Cli = {
  configDir: string;
  loop: (rounds: number) => Promise<string[]>;
  repo: string;
  run: (...argv: string[]) => Promise<Run>;
  stateDir: string;
};

const fake = join(import.meta.dir, '../demo/fake-claude.ts');

const fakePi = join(import.meta.dir, '../demo/fake-pi.ts');

export type Spawners = {
  detach?: Detach;
  start?: Start;
};

function io(
  out: string[],
  err: string[],
  rounds: number,
  spawners: Spawners = {},
): Io {
  let slept = 0;
  return {
    ...spawners,
    err: (line): number => err.push(line),
    out: (line): number => out.push(line),
    sleep: (): Promise<void> => {
      slept += 1;
      return slept < rounds ? Promise.resolve() : Promise.reject('stop');
    },
    stdin: (): Promise<string> => Promise.resolve(''),
  };
}

async function looped(env: Env, rounds: number): Promise<string[]> {
  const out: string[] = [];
  const ran = runCommand(
    [
      'work',
    ],
    env,
    io(out, out, rounds),
  );
  await expect(ran).rejects.toBe('stop');
  return out;
}

export function createCli(bin = fake, spawners: Spawners = {}): Cli {
  const root = mkdtempSync(join(tmpdir(), 'igor-cli-'));
  const configDir = join(root, 'config');
  mkdirSync(configDir);
  writeFileSync(join(configDir, 'claude-token'), 'tok\n');
  chmodSync(join(configDir, 'claude-token'), 0o600);
  const repo = withOrigin(scratchRepo());
  const env = {
    configDir,
    claudeBin: bin,
    cwd: repo,
    ghBin: fakeGh().bin,
    piBin: fakePi,
    stateDir: join(root, 'state'),
  };
  return {
    configDir,
    repo,
    loop: (rounds) => looped(env, rounds),
    run: async (...argv): Promise<Run> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCommand(argv, env, io(out, err, 0, spawners));
      return {
        code,
        err: err.join('\n'),
        out: out.join('\n'),
      };
    },
    stateDir: env.stateDir,
  };
}

export async function started(): Promise<Cli> {
  const cli = createCli();
  expect(
    (
      await cli.run(
        'init',
        cli.repo,
        '--forge',
        'github',
        '--gate',
        'tests=true',
      )
    ).code,
  ).toBe(0);
  git(cli.repo, 'checkout', '-q', '-b', 'operator');
  expect((await cli.run('idea', 'Add a dark mode')).out).toBe(
    '#1 Add a dark mode',
  );
  return cli;
}

export function specced(cli: Cli, itemId = 1): void {
  const store = openStore(cli.stateDir);
  settle(store, changeWorkflow, itemId, {
    doneWhen: [
      'dark.txt exists',
    ],
    goal: 'A dark mode',
    tests: [],
    tier: 'low',
  });
  move(store, changeWorkflow, itemId, 'success');
  store.close();
}

export async function work(cli: Cli, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    expect((await cli.run('work', '--once')).code).toBe(0);
  }
}
