import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { isWorkerUp, withLock } from './lock.ts';

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), 'igor-lock-'));
}

test('a second igor work while the first runs is refused', async () => {
  const dir = stateDir();
  await withLock(dir, async () => {
    await expect(withLock(dir, () => Promise.resolve(1))).rejects.toThrow(
      'igor work is already running',
    );
  });
});

test('a lock left by a dead process is taken over', async () => {
  const dir = stateDir();
  writeFileSync(join(dir, 'work.lock'), '999999\n');
  expect(await withLock(dir, () => Promise.resolve('ran'))).toBe('ran');
});

test('the lock is gone afterwards, even when the work throws', async () => {
  const dir = stateDir();
  await expect(
    withLock(dir, () => Promise.reject(new IgorError('runner', 'boom'))),
  ).rejects.toThrow('boom');
  expect(existsSync(join(dir, 'work.lock'))).toBe(false);
  expect(await withLock(dir, () => Promise.resolve(2))).toBe(2);
});

test("another user's live process keeps its lock", async () => {
  const dir = stateDir();
  writeFileSync(join(dir, 'work.lock'), '1\n');
  await expect(withLock(dir, () => Promise.resolve(1))).rejects.toThrow(
    'igor work is already running',
  );
});

test('an unwritable state folder fails with its own error', async () => {
  const dir = join(stateDir(), 'missing');
  await expect(withLock(dir, () => Promise.resolve(1))).rejects.toThrow(
    'ENOENT',
  );
});

test('the worker is up only while a live process holds the lock', async () => {
  const dir = stateDir();
  expect(isWorkerUp(dir)).toBe(false);
  await withLock(dir, () => {
    expect(isWorkerUp(dir)).toBe(true);
    return Promise.resolve();
  });
  expect(isWorkerUp(dir)).toBe(false);
  writeFileSync(join(dir, 'work.lock'), '999999\n');
  expect(isWorkerUp(dir)).toBe(false);
});
