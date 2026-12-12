import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { itemState } from '../item/index.ts';
import { openStore } from '../store/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { nextIdea, seedDemo } from './demo.ts';

test('the demo seeds two real repos with work at several steps', async () => {
  const root = mkdtempSync(join(tmpdir(), 'igor-demo-test-'));
  const env = await seedDemo(root);
  expect(env.IGOR_TMUX_SOCKET).toBe('igor-demo');
  const token = join(env.IGOR_CONFIG_DIR ?? '', 'claude-token');
  expect(statSync(token).mode & 0o777).toBe(0o600);
  const store = openStore(env.IGOR_STATE_DIR ?? '');
  expect(store.projects().map((p) => p.name)).toEqual([
    'api',
    'site',
  ]);
  const states = store
    .items()
    .map((i) => itemState(store, changeWorkflow, i.id));
  expect(states.map((i) => i.step)).toEqual([
    'approve',
    'approve',
    'brainstorm',
    'brainstorm',
  ]);
  expect(states[3]?.after).toBe(3);
  await nextIdea(env, root, 0);
  await nextIdea(env, root, 1);
  const added = store.items().slice(4);
  expect(
    added.map((i) => itemState(store, changeWorkflow, i.id).title),
  ).toEqual([
    'Log slow requests',
    'Add a sitemap',
  ]);
  store.close();
  rmSync(root, {
    force: true,
    recursive: true,
  });
});
