import { expect, test } from 'bun:test';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { operatorInbox } from '../inbox/index.ts';
import { itemState, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { fails, happy, ok, step, stuck, toBuild, w, world } from './world.ts';

test('a crash stops the item at build, in the inbox', async () => {
  const x = world();
  await toBuild(x);
  expect((await x.work(fails('crash')))?.outcome).toBe('recorded');
  expect(step(x)).toBe('build');
  expect(stuck(x)).toContain('the crash');
  expect(operatorInbox(x.store, w).map((i) => i.id)).toEqual([
    x.itemId,
  ]);
});

test('an outage waits, retries, then moves on, never stuck', async () => {
  const x = world();
  await toBuild(x);
  await x.work(fails('api_unavailable'));
  expect(stuck(x)).toBeNull();
  expect(await x.work()).toBeNull();
  x.clock.now = new Date('2026-12-04T08:01:01.000Z');
  await x.work();
  expect(step(x)).toBe('gates');
  expect(stuck(x)).toBeNull();
});

test('four outages in a row mark the item stuck', async () => {
  const x = world();
  await toBuild(x);
  for (const minute of [
    '00',
    '02',
    '08',
    '24',
  ]) {
    x.clock.now = new Date(`2026-12-04T08:${minute}:00.000Z`);
    await x.work(fails('api_unavailable'));
  }
  expect(stuck(x)).toContain('the api_unavailable');
});

test('a usage limit waits until it resets', async () => {
  const x = world();
  await toBuild(x);
  await x.work(
    fails('usage_limit', {
      retryAt: '2026-12-04T12:00:00.000Z',
    }),
  );
  x.clock.now = new Date('2026-12-04T11:59:00.000Z');
  expect(await x.work()).toBeNull();
  x.clock.now = new Date('2026-12-04T12:00:01.000Z');
  await x.work();
  expect(step(x)).toBe('gates');
});

test('an artifact failing its format check stops the item', async () => {
  const x = world();
  await x.work({
    ...happy,
    shape: ok('Banana.'),
  });
  expect(step(x)).toBe('shape');
  expect(stuck(x)).toContain('spec should be an object');
});

test('a ship that conflicts goes back to review with git output', async () => {
  const x = world();
  await toBuild(x);
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  git(x.repo, 'checkout', '-q', 'main');
  writeFileSync(join(x.repo, 'feature.txt'), 'light\n');
  git(x.repo, 'add', 'feature.txt');
  git(x.repo, 'commit', '-q', '-m', 'light');
  git(x.repo, 'checkout', '-q', 'operator');
  move(x.store, w, x.itemId, 'approve');
  expect((await x.work())?.outcome).toBe('fail');
  expect(step(x)).toBe('review');
  expect(
    JSON.stringify(itemState(x.store, w, x.itemId).artifacts.ship),
  ).toContain('CONFLICT');
});

test('the build run is told every open pushback', async () => {
  const x = world();
  await toBuild(x);
  x.store.append({
    data: {
      note: 'Use the system setting too',
      pushbackId: 1,
      step: 'build',
    },
    itemId: x.itemId,
    type: 'pushback.opened',
  });
  await x.work();
  expect(x.seen[1]?.context).toContain('Use the system setting too');
  expect(x.seen[1]?.context).toContain('A dark mode');
});

test('ship "pr" is refused until plan 4, and says so', async () => {
  const x = world();
  const file = join(x.repo, '.igor', 'config.json');
  const cfg = readFileSync(file, 'utf8').replace('"merge"', '"pr"');
  writeFileSync(file, cfg);
  await toBuild(x);
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  move(x.store, w, x.itemId, 'approve');
  expect((await x.work())?.outcome).toBe('recorded');
  expect(step(x)).toBe('ship');
  expect(stuck(x)).toContain('arrives in plan 4');
});

test("the build run's summary is capped at 600 characters", async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    ...happy,
    build: ok({
      pushbacks: [],
      summary: 'x'.repeat(700),
    }),
  });
  const build = itemState(x.store, w, x.itemId).artifacts.build;
  expect(JSON.stringify(build)).toContain(`${'x'.repeat(600)}…"`);
});

test('a build closes the pushbacks it says it resolved', async () => {
  const x = world();
  await toBuild(x);
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
  const id = pushBack(x.store, w, x.itemId, 'Add a test for the toggle');
  await x.work({
    ...happy,
    build: ok({
      pushbacks: [
        {
          id,
          name: 'toggle.test.ts',
          reason: 'the toggle had no test',
          resolution: 'check',
        },
      ],
      summary: 'Added the test.',
    }),
  });
  expect(itemState(x.store, w, x.itemId).openPushbacks).toEqual([]);
});

function hook(x: World, script: string): void {
  const file = join(x.repo, '.git', 'hooks', 'pre-commit');
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
}

test('a failing commit hook sends the build back with its output', async () => {
  const x = world();
  hook(
    x,
    [
      'f="$(git rev-parse --git-common-dir)/hooked"',
      '[ -e "$f" ] && exit 0',
      'touch "$f"',
      'echo no secrets please >&2',
      'exit 1',
    ].join('\n'),
  );
  await toBuild(x);
  await x.work();
  expect(step(x)).toBe('build');
  expect(stuck(x)).toBeNull();
  await x.work();
  expect(x.seen.at(-1)?.context).toContain('no secrets please');
  expect(step(x)).toBe('gates');
});

test('commit hooks failing twice in a row stop the item', async () => {
  const x = world();
  hook(x, 'echo no secrets please >&2\nexit 1');
  await toBuild(x);
  await x.work();
  await x.work();
  expect(stuck(x)).toContain('no secrets please');
  expect(stuck(x)).toContain('twice in a row');
});

test("a gate failure is in the next build run's context", async () => {
  const x = world();
  const file = join(x.repo, '.igor', 'config.json');
  const cfg = readFileSync(file, 'utf8').replace(
    '"true"',
    '"sh", "-c", "echo broken thing; exit 1"',
  );
  writeFileSync(file, cfg);
  await toBuild(x);
  await x.work();
  await x.work();
  expect(step(x)).toBe('build');
  await x.work();
  const context = x.seen.at(-1)?.context ?? '';
  expect(context).toContain('The gates failed');
  expect(context).toContain('broken thing');
});

async function failingGates(): Promise<World> {
  const x = world();
  const file = join(x.repo, '.igor', 'config.json');
  const cfg = readFileSync(file, 'utf8').replace('"true"', '"false"');
  writeFileSync(file, cfg);
  await toBuild(x);
  return x;
}

test('failed gates say which gate, on the item and in the result', async () => {
  const x = await failingGates();
  await x.work();
  expect((await x.work())?.reason).toBe('tests (exit 1)');
  expect(itemState(x.store, w, x.itemId).bounced).toEqual({
    reason: 'tests (exit 1)',
    step: 'gates',
  });
});

test('a later success clears the failure', async () => {
  const x = await failingGates();
  await x.work();
  await x.work();
  await x.work();
  expect(itemState(x.store, w, x.itemId).bounced).toBeNull();
});
