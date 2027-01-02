#!/usr/bin/env bun
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { useGithubApp } from '../git/index.ts';
import { logError } from '../log/index.ts';
import { dirsOf, readGithubApp } from '../machine/index.ts';
import { stopServer } from '../tmux/index.ts';
import { attach, board, mend, session, sidebar, stateDir } from './app.ts';
import { stopWorker } from './background.ts';
import { chat } from './chat.ts';
import { commandNames, runCommand } from './commands.ts';
import type { Ask } from './ctx.ts';
import { nextIdea, seedDemo } from './demo.ts';
import { detachWorker } from './detach.ts';
import type { Child } from './supervise.ts';
import { linesOf } from './supervise.ts';

function echo(isOn: boolean): void {
  Bun.spawnSync(
    [
      'stty',
      isOn ? 'echo' : '-echo',
    ],
    {
      stdin: 'inherit',
    },
  );
}

function terminalAsk(): Ask | undefined {
  if (!(process.stdin.isTTY && process.stdout.isTTY)) {
    return undefined;
  }
  const lines = createInterface({
    input: process.stdin,
  })[Symbol.asyncIterator]();
  return async (question, secret = false) => {
    process.stdout.write(question);
    echo(!secret);
    const read = await lines.next();
    echo(true);
    return read.done ? undefined : String(read.value);
  };
}

function fail(error: unknown): void {
  console.error(logError(stateDir(), error));
  process.exit(1);
}

process.on('uncaughtException', fail);

process.on('unhandledRejection', fail);

const [command, arg] = process.argv.slice(2);

if (command === 'chat') {
  process.exit(await chat(...process.argv.slice(3)));
}

useGithubApp(readGithubApp(dirsOf(process.env, homedir()).config));

if (command === 'demo') {
  if (process.env.TMUX) {
    console.error('igor demo starts its own tmux server; run it outside tmux');
    process.exit(1);
  }
  const root = mkdtempSync(join(tmpdir(), 'igor-demo-'));
  console.log('setting up the demo…');
  const demoEnv = await seedDemo(root);
  const ran = Bun.spawn(
    [
      process.execPath,
      Bun.main,
    ],
    {
      env: {
        ...process.env,
        ...demoEnv,
      },
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  let count = 0;
  const feed = setInterval(() => {
    void nextIdea(demoEnv, root, count);
    count += 1;
  }, 45_000);
  const code = await ran.exited;
  clearInterval(feed);
  stopWorker(demoEnv.IGOR_STATE_DIR ?? '');
  stopServer('igor-demo');
  rmSync(root, {
    force: true,
    recursive: true,
  });
  process.exit(code);
}

if (command !== undefined && commandNames.includes(command)) {
  const env = {
    configDir: dirsOf(process.env, homedir()).config,
    curlBin: process.env.IGOR_CURL_BIN,
    cwd: process.cwd(),
    ghBin: process.env.IGOR_GH_BIN,
    githubUrl: process.env.IGOR_GITHUB_URL,
    isService: process.env.INVOCATION_ID !== undefined,
    piAgentDir: process.env.PI_CODING_AGENT_DIR,
    piBin: process.env.IGOR_PI_BIN,
    reposDir: dirsOf(process.env, homedir()).repos,
    stateDir: stateDir(),
  };
  const io = {
    detach: detachWorker,
    err: (line: string): void => console.error(line),
    out: (line: string): void => console.log(line),
    sleep: (ms: number): Promise<void> => Bun.sleep(ms),
    start: (name: string): Child => {
      const child = Bun.spawn(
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
        exited: child.exited,
        kill: (): void => child.kill(),
        streams: [
          linesOf(child.stdout),
          linesOf(child.stderr),
        ],
      };
    },
    stdin: (): Promise<string> => Bun.stdin.text(),
    ...([
      'init',
      'setup',
    ].includes(command ?? '')
      ? {
          ask: terminalAsk(),
        }
      : {}),
  };
  process.exit(await runCommand(process.argv.slice(2), env, io));
}

if (command === 'sidebar') {
  await sidebar();
  process.exit(0);
}

if (command === 'mend') {
  mend();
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
    'chat',
    'demo',
  ].join(' | ')}]`,
);

process.exit(2);
