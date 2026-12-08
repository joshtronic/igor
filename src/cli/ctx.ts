import { IgorError } from '../errors/index.ts';
import type { Store } from '../store/index.ts';
import type { Start } from './supervise.ts';

export type Env = {
  configDir: string;
  cwd: string;
  stateDir: string;
  claudeBin?: string;
  ghBin?: string;
};

export type Io = {
  err: (line: string) => void;
  out: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
  stdin: () => Promise<string>;
  start?: Start;
};

export type Ctx = {
  args: string[];
  env: Env;
  io: Io;
  store: Store;
};

export type Command = (c: Ctx) => Promise<number> | number;

export function usage(c: Ctx, line: string): number {
  c.io.err(`usage: igor ${line}`);
  return 2;
}

export function refuse(message: string): never {
  throw new IgorError('cli', message);
}

export function idOf(arg: string | undefined): number | undefined {
  return arg && /^\d+$/.test(arg) ? Number(arg) : undefined;
}

export async function textOf(c: Ctx, from: string[]): Promise<string> {
  const given = from.join(' ').trim();
  return given === '' ? (await c.io.stdin()).trim() : given;
}

type TextFrom = 'args' | 'none' | 'stdin';

export function onItem(
  line: string,
  from: TextFrom,
  act: (c: Ctx, id: number, text: string) => string,
): Command {
  return async (c) => {
    const id = idOf(c.args[0]);
    const rest = c.args.slice(1);
    const text =
      from === 'stdin' ? await textOf(c, rest) : rest.join(' ').trim();
    if (id === undefined || (from !== 'none' && text === '')) {
      return usage(c, line);
    }
    c.io.out(act(c, id, text));
    return 0;
  };
}
