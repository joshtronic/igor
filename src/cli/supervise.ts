import type { Store } from '../store/index.ts';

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

export async function supervise(
  io: Said,
  store: Store,
  start: Start,
): Promise<never> {
  const running = new Map<string, Child>();
  using stop = new DisposableStack();
  stop.defer(() => {
    for (const child of running.values()) {
      child.kill();
    }
  });
  for (;;) {
    for (const { name } of store.projects()) {
      if (!running.has(name)) {
        const child = start(name);
        running.set(name, child);
        void relay(io, name, child);
      }
    }
    await io.sleep(10_000);
  }
}
