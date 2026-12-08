#!/usr/bin/env bun
import { homedir } from 'node:os';
import { demoSource, runCenter, tick } from '../center/index.ts';
import { logError } from '../log/index.ts';
import { attach, board, session, sidebar, stateDir } from './app.ts';
import { commandNames, runCommand } from './commands.ts';
import { dirsOf } from './dirs.ts';
import type { Child } from './supervise.ts';
import { linesOf } from './supervise.ts';

function fail(e: unknown): void {
  console.error(logError(stateDir(), e));
  process.exit(1);
}

process.on('uncaughtException', fail);

process.on('unhandledRejection', fail);

const [command, arg] = process.argv.slice(2);

if (command === 'demo') {
  await runCenter(demoSource(), tick);
  process.exit(0);
}

if (command !== undefined && commandNames.includes(command)) {
  const env = {
    claudeBin: process.env.IGOR_CLAUDE_BIN,
    configDir: dirsOf(process.env, homedir()).config,
    cwd: process.cwd(),
    ghBin: process.env.IGOR_GH_BIN,
    stateDir: stateDir(),
  };
  const io = {
    err: (line: string): void => console.error(line),
    out: (line: string): void => console.log(line),
    sleep: (ms: number): Promise<void> => Bun.sleep(ms),
    start: (name: string): Child => {
      const p = Bun.spawn(
        [
          process.execPath,
          Bun.main,
          'work',
          '--project',
          name,
        ],
        {
          stderr: 'pipe',
          stdout: 'pipe',
        },
      );
      return {
        exited: p.exited,
        kill: (): void => p.kill(),
        streams: [
          linesOf(p.stdout),
          linesOf(p.stderr),
        ],
      };
    },
    stdin: (): Promise<string> => Bun.stdin.text(),
  };
  process.exit(await runCommand(process.argv.slice(2), env, io));
}

if (command === 'sidebar') {
  await sidebar();
  process.exit(0);
}

if (command === 'board') {
  await board();
  process.exit(0);
}

if (command === 'session' && arg) {
  await session(Number(arg));
  process.exit(0);
}

if (command === undefined) {
  process.exit(await attach());
}

console.error(
  `usage: igor [${[
    ...commandNames,
    'demo',
  ].join(' | ')}]`,
);

process.exit(2);
