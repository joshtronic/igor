import { afterEach, beforeEach } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Store } from '../store/index.ts';
import { openStore } from '../store/index.ts';

export type Scratch = {
  projectId: () => number;
  reopen: () => void;
  store: () => Store;
};

export function scratchStore(): Scratch {
  let dir = '';
  let store: Store | undefined;
  let projectId = 0;
  function current(): Store {
    if (!store) {
      throw new IgorError('store', 'the scratch store is not open');
    }
    return store;
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'igor-item-'));
    store = openStore(dir);
    projectId = store.addProject({ name: 'igor', path: '/repos/igor' }).id;
  });
  afterEach(async () => {
    current().close();
    store = undefined;
    await rm(dir, { force: true, recursive: true });
  });
  return {
    projectId: (): number => projectId,
    reopen: (): void => {
      current().close();
      store = openStore(dir);
    },
    store: current,
  };
}
