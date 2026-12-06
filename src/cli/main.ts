#!/usr/bin/env bun
import { homedir } from 'node:os';
import { join } from 'node:path';
import { demoSource, runCenter, tick } from '../center/index.ts';
import { logError } from '../log/index.ts';
import { attach, dashboard, session, sidebar, stateDir } from './app.ts';
import { runCommand } from './commands.ts';

function fail(e: unknown): void {
  console.error(logError(stateDir(), e));
  process.exit(1);
}

process.on('uncaughtException', fail);

process.on('unhandledRejection', fail);

const [command, arg] = process.argv.slice(2);

const commandNames = [
  'approve',
  'idea',
  'inbox',
  'init',
  'push',
  'retry',
  'show',
  'work',
];

if (command === 'demo') {
  await runCenter(demoSource(), tick);
  process.exit(0);
}

if (command !== undefined && commandNames.includes(command)) {
  const env = {
    claudeBin: process.env.IGOR_CLAUDE_BIN,
    configDir:
      process.env.IGOR_CONFIG_DIR ?? join(homedir(), '.config/igor-harness'),
    cwd: process.cwd(),
    ghBin: process.env.IGOR_GH_BIN,
    stateDir: stateDir(),
  };
  const io = {
    err: (line: string): void => console.error(line),
    out: (line: string): void => console.log(line),
    sleep: (ms: number): Promise<void> => Bun.sleep(ms),
    stdin: (): Promise<string> => Bun.stdin.text(),
  };
  process.exit(await runCommand(process.argv.slice(2), env, io));
}

if (command === 'sidebar') {
  await sidebar(arg === 'overview');
  process.exit(0);
}

if (command === 'session' && arg) {
  await session(Number(arg));
  process.exit(0);
}

if (command === undefined) {
  process.exit(await attach());
}

if (command === 'dashboard') {
  dashboard();
} else {
  console.error(
    `usage: igor [${[
      ...commandNames,
      'demo',
    ].join(' | ')}]`,
  );
  process.exit(2);
}
