import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { operatorInbox } from '../inbox/index.ts';
import { itemState, move } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { git } from '../testing/index.ts';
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
    pm: ok('Banana.'),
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

test('the builder is told every open pushback', async () => {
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

test("the builder's summary is capped at 600 characters", async () => {
  const x = world();
  await toBuild(x);
  await x.work({
    ...happy,
    builder: ok({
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
    builder: ok({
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
