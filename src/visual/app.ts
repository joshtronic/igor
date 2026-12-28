import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { killGroup } from '../engine/index.ts';
import { withoutGitVars } from '../git/index.ts';

export type App = {
  hasExited: () => boolean;
  stop: () => void;
  url: string;
};

const answerMs = 60_000;

export function freePort(): number {
  const server = Bun.serve({
    fetch: () => new Response(''),
    port: 0,
  });
  const port = server.port ?? 0;
  server.stop(true);
  return port;
}

export function onPort(url: string, port: number): string {
  const moved = new URL(url);
  moved.port = String(port);
  return moved.href;
}

export function startApp(
  command: string,
  cwd: string,
  url: string,
  log: string,
): App {
  const port = freePort();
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
    hasExited: (): boolean => child.exitCode !== null,
    stop: (): void => killGroup(child.pid ?? 0),
    url: onPort(url, port),
  };
}

export async function isAnswering(
  url: string,
  ms = answerMs,
  hasExited = (): boolean => false,
): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until && !hasExited()) {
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
