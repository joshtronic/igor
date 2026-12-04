#!/usr/bin/env bun
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { demoSource, runCenter, storeSource, tick } from '../center/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';

const [command] = process.argv.slice(2);

function stateDir(): string {
  return (
    process.env.IGOR_STATE_DIR ?? join(homedir(), '.local/state/igor-harness')
  );
}

if (command === 'demo') {
  await runCenter(demoSource(), tick);
  process.exit(0);
}

if (command === undefined) {
  mkdirSync(stateDir(), {
    recursive: true,
  });
  const store = openStore(stateDir());
  await runCenter(storeSource(store, changeWorkflow));
  store.close();
  process.exit(0);
}

console.error('usage: igor [demo]');

console.error('the other commands arrive with Task 10');

process.exit(2);
