import { IgorError } from '../errors/index.ts';
import type { Store } from '../store/index.ts';
import type { Detach } from './background.ts';
import type { Start } from './supervise.ts';

export type Env = {
  configDir: string;
  cwd: string;
  stateDir: string;
  curlBin?: string;
  ghBin?: string;
  githubUrl?: string;
  isService?: boolean;
  piAgentDir?: string;
  piBin?: string;
  platform?: string;
  reposDir?: string;
};

export type Ask = (
  question: string,
  secret?: boolean,
) => Promise<string | undefined>;

export type Io = {
  err: (line: string) => void;
  out: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
  stdin: () => Promise<string>;
  ask?: Ask;
  detach?: Detach;
  start?: Start;
};

export type Ctx = {
  args: string[];
  env: Env;
  io: Io;
  store: Store;
};

export type Command = (ctx: Ctx) => Promise<number> | number;

export function usage(ctx: Ctx, line: string): number {
  ctx.io.err(`usage: igor ${line}`);
  return 2;
}

export function refuse(message: string): never {
  throw new IgorError('cli', message);
}

export function idOf(arg: string | undefined): number | undefined {
  return arg && /^\d+$/.test(arg) ? Number(arg) : undefined;
}

export async function textOf(ctx: Ctx, from: string[]): Promise<string> {
  const given = from.join(' ').trim();
  return given === '' ? (await ctx.io.stdin()).trim() : given;
}

type TextFrom = 'args' | 'none' | 'stdin';

export function onItem(
  line: string,
  from: TextFrom,
  act: (ctx: Ctx, id: number, text: string) => string,
): Command {
  return async (ctx) => {
    const id = idOf(ctx.args[0]);
    const rest = ctx.args.slice(1);
    const text =
      from === 'stdin' ? await textOf(ctx, rest) : rest.join(' ').trim();
    const isFlag = rest[0]?.startsWith('-') === true;
    if (id === undefined || (from !== 'none' && (text === '' || isFlag))) {
      return usage(ctx, line);
    }
    ctx.io.out(act(ctx, id, text));
    return 0;
  };
}
