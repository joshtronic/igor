import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';
import type { Child } from './supervise.ts';
import { backoffMs, linesOf, supervise } from './supervise.ts';

async function* said(lines: string[]): AsyncGenerator<string> {
  for (const line of lines) {
    yield await Promise.resolve(line);
  }
}

function child(lines: string[], killed: string[], name: string): Child {
  return {
    exited: Promise.resolve(0),
    kill: (): number => killed.push(name),
    streams: [
      said(lines),
    ],
  };
}

function createStore(): Store {
  const store = openStore(mkdtempSync(join(tmpdir(), 'igor-supervise-')));
  store.addProject({
    name: 'api',
    path: '/api',
  });
  return store;
}

test('plain work runs a worker per project, prefixing its lines', async () => {
  const store = createStore();
  const out: string[] = [];
  const killed: string[] = [];
  let rounds = 0;
  const ran = supervise(
    {
      out: (line): number => out.push(line),
      sleep: (): Promise<void> => {
        rounds += 1;
        if (rounds === 1) {
          store.addProject({
            name: 'site',
            path: '/site',
          });
        }
        return rounds < 3 ? Promise.resolve() : Promise.reject('stop');
      },
    },
    store,
    (name) =>
      child(
        [
          `#1 build: ${name}`,
        ],
        killed,
        name,
      ),
  );
  await expect(ran).rejects.toBe('stop');
  expect(out.toSorted()).toEqual([
    '[api] #1 build: api',
    '[api] worker stopped (exit 0)',
    '[site] #1 build: site',
    '[site] worker stopped (exit 0)',
  ]);
  expect(killed).toEqual([
    'api',
    'site',
  ]);
});

async function read(
  stream: ReadableStream<Uint8Array> | null,
): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of linesOf(stream)) {
    lines.push(line);
  }
  return lines;
}

test('a stream is read by line, with or without a last newline', async () => {
  const both = [
    'one',
    'two',
  ];
  expect(await read(new Response('one\ntwo\n').body)).toEqual(both);
  expect(await read(new Response('one\ntwo').body)).toEqual(both);
  expect(await read(null)).toEqual([]);
});

test('crashes back off from 5 minutes, doubling up to an hour', () => {
  expect(
    [
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      9,
    ].map((crashes) => backoffMs(crashes) / 60_000),
  ).toEqual([
    0,
    0,
    5,
    10,
    20,
    40,
    60,
    60,
  ]);
});

test('a crashed worker restarts, and backs off after three', async () => {
  const store = createStore();
  const out: string[] = [];
  let now = 0;
  let rounds = 0;
  let starts = 0;
  const file = join(mkdtempSync(join(tmpdir(), 'igor-crash-')), 'c.json');
  const ran = supervise(
    {
      out: (line): number => out.push(line),
      sleep: async (): Promise<void> => {
        await Bun.sleep(5);
        rounds += 1;
        if (rounds === 6) {
          now += 5 * 60_000;
        }
        return rounds < 8 ? undefined : Promise.reject('stop');
      },
    },
    store,
    (): Child => {
      starts += 1;
      return {
        exited: Promise.resolve(1),
        kill: (): undefined => undefined,
        streams: [],
      };
    },
    {
      clock: () => now,
      crashFile: file,
    },
  );
  await expect(ran).rejects.toBe('stop');
  expect(starts).toBe(4);
  expect(parseJson(readFileSync(file, 'utf8'), 'crashes')).toEqual({
    api: {
      crashes: 4,
      retryAt: 15 * 60_000,
    },
  });
  expect(out).toContain('[api] worker stopped (exit 1)');
  expect(out).toContain('[api] 3 crashes in a row; next try in 5m');
  expect(out).toContain('[api] 4 crashes in a row; next try in 10m');
});

test('while draining no worker starts, and a stop is no crash', async () => {
  const store = createStore();
  let isDraining = false;
  let rounds = 0;
  let starts = 0;
  const out: string[] = [];
  const ran = supervise(
    {
      out: (line): number => out.push(line),
      sleep: async (): Promise<void> => {
        await Bun.sleep(5);
        rounds += 1;
        isDraining = rounds < 4;
        return rounds < 5 ? undefined : Promise.reject('stop');
      },
    },
    store,
    (): Child => {
      starts += 1;
      return {
        exited: Promise.resolve(0),
        kill: (): undefined => undefined,
        streams: [],
      };
    },
    {
      clock: () => 0,
      isDraining: () => isDraining,
    },
  );
  await expect(ran).rejects.toBe('stop');
  expect(starts).toBe(2);
  expect(out.filter((line) => line.includes('crashes in a row'))).toEqual([]);
});

test('the supervisor stops once a release asks it to', async () => {
  const store = createStore();
  const seen: number[] = [];
  const ran = supervise(
    {
      out: (): undefined => undefined,
      sleep: (): Promise<void> => Bun.sleep(5),
    },
    store,
    (): Child => ({
      exited: Bun.sleep(20).then(() => 0),
      kill: (): undefined => undefined,
      streams: [],
    }),
    {
      isDraining: () => seen.length > 0,
      release: (running): boolean => {
        seen.push(running);
        return running === 0;
      },
    },
  );
  expect(await ran).toBe(0);
  expect(seen[0]).toBe(1);
  expect(seen.at(-1)).toBe(0);
});

test('shutdown waits for the final worker exit message', async () => {
  const store = createStore();
  const out: string[] = [];
  const exit = Promise.withResolvers<number>();
  const ran = supervise(
    {
      out: (line): number => out.push(line),
      sleep: (): Promise<void> => Promise.reject('stop'),
    },
    store,
    () => ({
      exited: exit.promise,
      kill: (): void => {
        setTimeout(() => exit.resolve(0), 10);
      },
      streams: [],
    }),
  );
  await expect(ran).rejects.toBe('stop');
  expect(out).toEqual([
    '[api] worker stopped (exit 0)',
  ]);
  store.close();
});
