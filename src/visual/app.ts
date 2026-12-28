import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { createServer } from 'node:net';
import { killGroup } from '../engine/index.ts';
import { withoutGitVars } from '../git/index.ts';

export type App = {
  stop: () => void;
  url: string;
};

const answerMs = 60_000;

export function freePort(): Promise<number> {
  const server = createServer();
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        done(typeof address === 'object' && address ? address.port : 0),
      );
    }),
  );
}

export function onPort(url: string, port: number): string {
  const moved = new URL(url);
  moved.port = String(port);
  return moved.href;
}

export async function startApp(
  command: string,
  cwd: string,
  url: string,
  log: string,
): Promise<App> {
  const port = await freePort();
  const out = openSync(log, 'w');
  const child = spawn(
    'sh',
    [
      '-c',
      command,
    ],
    {
      cwd,
      detached: true,
      env: {
        ...withoutGitVars(),
        PORT: String(port),
      },
      stdio: [
        'ignore',
        out,
        out,
      ],
    },
  );
  return {
    stop: (): void => killGroup(child.pid ?? 0),
    url: onPort(url, port),
  };
}

export async function isAnswering(
  url: string,
  ms = answerMs,
): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const isUp = await fetch(url).then(
      () => true,
      () => false,
    );
    if (isUp) {
      return true;
    }
    await Bun.sleep(250);
  }
  return false;
}
