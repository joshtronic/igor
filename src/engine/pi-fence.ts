import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fencedCommand, startProxy } from '../sandbox/index.ts';

type Event = Record<string, unknown>;

export type Fenced = (event: Event) => unknown;

function isInside(writable: string, path: string): boolean {
  if (/^[@~]/.test(path) || path.split(sep).includes('..')) {
    return false;
  }
  const rel = relative(writable, resolve(process.cwd(), path));
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return false;
  }
  let current = writable;
  for (const part of rel.split(sep)) {
    if (part.toLowerCase() === '.git') {
      return false;
    }
    current = join(current, part);
    const stat = lstatSync(current, {
      throwIfNoEntry: false,
    });
    if (stat && !stat.isDirectory() && !(stat.isFile() && stat.nlink === 1)) {
      return false;
    }
  }
  return true;
}

export async function startFence(
  allowHosts: string[],
  writable = process.cwd(),
  also: string[] = [],
): Promise<Fenced> {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'igor-fence-')));
  process.on('exit', () =>
    rmSync(temp, {
      force: true,
      recursive: true,
    }),
  );
  const socket = join(temp, 'proxy.sock');
  const proxy = await startProxy(allowHosts, socket);
  const fence = {
    socket,
    temp,
    also: also.map((dir) => realpathSync(dir)),
    bridge: join(import.meta.dirname, '../sandbox/bridge.ts'),
    cwd: realpathSync(writable),
    node: process.execPath,
    port: proxy.port,
  };
  return (event) => {
    const input = event.input;
    if (typeof input !== 'object' || input === null) {
      return undefined;
    }
    if (event.toolName === 'bash' && 'command' in input) {
      const command = String(input.command);
      Object.assign(input, {
        command: fencedCommand(process.platform, fence, command),
      });
      return undefined;
    }
    const path = 'path' in input ? String(input.path) : undefined;
    const dirs = [
      writable,
      fence.cwd,
      ...also,
      ...fence.also,
    ];
    return path !== undefined && !dirs.some((dir) => isInside(dir, path))
      ? {
          block: true,
          reason: `Igor's sandbox lets you write only inside ${fence.cwd}.`,
        }
      : undefined;
  };
}
