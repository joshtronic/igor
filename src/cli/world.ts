import { expect } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeGh, git, scratchRepo, withOrigin } from '../testing/index.ts';
import type { Env, Io } from './commands.ts';
import { runCommand } from './commands.ts';
import type { Start } from './supervise.ts';

export type Run = {
  code: number;
  err: string;
  out: string;
};

export type Cli = {
  loop: (rounds: number) => Promise<string[]>;
  repo: string;
  run: (...argv: string[]) => Promise<Run>;
};

const fake = join(import.meta.dir, '../demo/fake-claude.ts');

function io(out: string[], err: string[], rounds: number, start?: Start): Io {
  let slept = 0;
  return {
    ...(start
      ? {
          start,
        }
      : {}),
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

export function createCli(bin = fake, start?: Start): Cli {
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
    stateDir: join(root, 'state'),
  };
  return {
    repo,
    loop: (rounds) => looped(env, rounds),
    run: async (...argv): Promise<Run> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCommand(argv, env, io(out, err, 0, start));
      return {
        code,
        err: err.join('\n'),
        out: out.join('\n'),
      };
    },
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

export async function work(cli: Cli, times: number): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    expect((await cli.run('work', '--once')).code).toBe(0);
  }
}
