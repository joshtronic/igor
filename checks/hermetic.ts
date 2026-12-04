import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withoutGitVars } from '../src/git/index.ts';

export type Env = Record<string, string | undefined>;

let shared: string | undefined;

const homes: string[] = [];

export function removeHermeticHomes(): void {
  for (const home of homes.splice(0)) {
    rmSync(home, {
      force: true,
      recursive: true,
    });
  }
  shared = undefined;
}

process.on('exit', removeHermeticHomes);

export function hermeticEnv(home: string): Env {
  return {
    ...withoutGitVars(),
    GIT_CONFIG_NOSYSTEM: '1',
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
  };
}

export function emptyHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'igor-home-'));
  homes.push(home);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tuseConfigOnly = true\n');
  return home;
}

export function sharedHermeticEnv(): Env {
  shared ??= emptyHome();
  return hermeticEnv(shared);
}

export function runGate(root: string, steps: string[][]): number {
  const env = hermeticEnv(emptyHome());
  for (const step of steps) {
    const ran = Bun.spawnSync(step, {
      env,
      cwd: root,
      stderr: 'inherit',
      stdout: 'inherit',
    });
    if (ran.exitCode !== 0) {
      return ran.exitCode ?? 1;
    }
  }
  return 0;
}
