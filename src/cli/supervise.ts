import { writeFileSync } from 'node:fs';
import type { Store } from '../store/index.ts';
import { writeCrash } from './crashes.ts';

export type Child = {
  exited: Promise<number>;
  kill: () => void;
  streams: AsyncIterable<string>[];
};

export type Start = (name: string) => Child;

type Said = {
  out: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
};

export async function* linesOf(
  stream: ReadableStream<Uint8Array> | null,
): AsyncGenerator<string> {
  if (!stream) {
    return;
  }
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of stream) {
    const lines = `${rest}${decoder.decode(chunk)}`.split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
  if (rest !== '') {
    yield rest;
  }
}

const minute = 60_000;

const steadyMs = 10 * minute;

type Life = {
  crashes: number;
  retryAt: number;
  startedAt: number;
  child?: Child;
  watching?: Promise<void>;
};

export function backoffMs(crashes: number): number {
  return crashes < 3
    ? 0
    : Math.min(60 * minute, 5 * minute * 2 ** (crashes - 3));
}

async function relay(io: Said, name: string, child: Child): Promise<void> {
  await Promise.all(
    child.streams.map(async (stream) => {
      for await (const line of stream) {
        io.out(`[${name}] ${line}`);
      }
    }),
  );
  io.out(`[${name}] worker stopped (exit ${await child.exited})`);
}

type Watch = {
  clock: () => number;
  isDraining: () => boolean;
  crashFile?: string;
};

type Supervised = Watch & {
  release: (running: number) => boolean;
};

async function watch(
  io: Said,
  name: string,
  life: Life,
  { clock, crashFile, isDraining }: Watch,
): Promise<void> {
  if (life.child) {
    await relay(io, name, life.child);
  }
  life.child = undefined;
  if (isDraining()) {
    return;
  }
  const lived = clock() - life.startedAt;
  life.crashes = lived >= steadyMs ? 1 : life.crashes + 1;
  const wait = backoffMs(life.crashes);
  life.retryAt = clock() + wait;
  if (crashFile) {
    writeCrash(crashFile, name, {
      crashes: life.crashes,
      retryAt: life.retryAt,
    });
  }
  if (wait > 0) {
    io.out(
      `[${name}] ${life.crashes} crashes in a row; `
        + `next try in ${wait / minute}m`,
    );
  }
}

export async function supervise(
  io: Said,
  store: Store,
  start: Start,
  {
    clock = Date.now,
    crashFile,
    isDraining = (): boolean => false,
    release = (): boolean => false,
  }: Partial<Supervised> = {},
): Promise<number> {
  const lives = new Map<string, Life>();
  if (crashFile) {
    writeFileSync(crashFile, '{}\n');
  }
  await using stop = new AsyncDisposableStack();
  stop.defer(async () => {
    const pending = [];
    for (const life of lives.values()) {
      life.child?.kill();
      pending.push(life.watching);
    }
    await Promise.allSettled(pending);
  });
  while (true) {
    for (const { name } of store.projects()) {
      const life = lives.get(name) ?? {
        crashes: 0,
        retryAt: 0,
        startedAt: 0,
      };
      lives.set(name, life);
      if (!(life.child || isDraining()) && clock() >= life.retryAt) {
        life.child = start(name);
        life.startedAt = clock();
        life.watching = watch(io, name, life, {
          clock,
          crashFile,
          isDraining,
        });
      }
    }
    const running = [
      ...lives.values(),
    ].filter((life) => life.child);
    if (release(running.length)) {
      return 0;
    }
    await io.sleep(10_000);
  }
}
