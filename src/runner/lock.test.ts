import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { isWorkerUp, withLock } from './lock.ts';

const api = {
  id: 1,
  name: 'api',
};

const site = {
  id: 2,
  name: 'site',
};

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-lock-'));
}

function lockOf(dir: string, id: number): string {
  mkdirSync(join(dir, 'locks'), {
    recursive: true,
  });
  return join(dir, 'locks', `${id}.lock`);
}

test('a second worker for the same project is refused, by name', async () => {
  const dir = stateDir();
  await withLock(
    dir,
    [
      api,
    ],
    async () => {
      await expect(
        withLock(
          dir,
          [
            api,
          ],
          () => Promise.resolve(1),
        ),
      ).rejects.toThrow('a worker is already running for api');
    },
  );
});

test('workers for different projects run at the same time', async () => {
  const dir = stateDir();
  const both = await withLock(
    dir,
    [
      api,
    ],
    () =>
      withLock(
        dir,
        [
          site,
        ],
        () => Promise.resolve('both'),
      ),
  );
  expect(both).toBe('both');
});

test('a worker for several projects takes none if one is held', async () => {
  const dir = stateDir();
  writeFileSync(lockOf(dir, 2), `${process.pid}\n`);
  await expect(
    withLock(
      dir,
      [
        api,
        site,
      ],
      () => Promise.resolve(1),
    ),
  ).rejects.toThrow('a worker is already running for site');
  expect(existsSync(lockOf(dir, 1))).toBe(false);
});

test('a lock left by a dead process is taken over', async () => {
  const dir = stateDir();
  writeFileSync(lockOf(dir, 1), '999999\n');
  const ran = await withLock(
    dir,
    [
      api,
    ],
    () => Promise.resolve('ran'),
  );
  expect(ran).toBe('ran');
});

test('the lock is gone afterwards, even when the work throws', async () => {
  const dir = stateDir();
  await expect(
    withLock(
      dir,
      [
        api,
      ],
      () => Promise.reject(new IgorError('runner', 'boom')),
    ),
  ).rejects.toThrow('boom');
  expect(existsSync(lockOf(dir, 1))).toBe(false);
});

test("another user's live process keeps its lock", async () => {
  const dir = stateDir();
  writeFileSync(lockOf(dir, 1), '1\n');
  await expect(
    withLock(
      dir,
      [
        api,
      ],
      () => Promise.resolve(1),
    ),
  ).rejects.toThrow('a worker is already running for api');
});

test('a worker is up per project, only while it holds the lock', async () => {
  const dir = stateDir();
  expect(isWorkerUp(dir, 1)).toBe(false);
  await withLock(
    dir,
    [
      api,
    ],
    () => {
      expect(isWorkerUp(dir, 1)).toBe(true);
      expect(isWorkerUp(dir, 2)).toBe(false);
      return Promise.resolve();
    },
  );
  expect(isWorkerUp(dir, 1)).toBe(false);
  writeFileSync(lockOf(dir, 1), '999999\n');
  expect(isWorkerUp(dir, 1)).toBe(false);
});
