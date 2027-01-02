import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { operatorInbox } from '../inbox/index.ts';
import { itemState } from '../item/index.ts';
import { pushBack } from '../pushback/index.ts';
import { git, hook, setGates } from '../testing/index.ts';
import type { World } from './world.ts';
import {
  builds,
  createWorld,
  fails,
  happy,
  ok,
  step,
  stuck,
  toBuild,
  toReview,
  workflow,
} from './world.ts';

test('a crash stops the item at build, in the inbox', async () => {
  const world = createWorld();
  await toBuild(world);
  expect((await world.work(fails('crash')))?.outcome).toBe('recorded');
  expect(step(world)).toBe('build');
  expect(stuck(world)).toContain('the crash');
  expect(operatorInbox(world.store, workflow).map((i) => i.id)).toEqual([
    world.itemId,
  ]);
});

test('an outage waits, retries, then moves on, never stuck', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work(fails('api_unavailable'));
  expect(stuck(world)).toBeNull();
  expect(await world.work()).toBeNull();
  world.clock.now = new Date('2026-12-04T08:01:01.000Z');
  await world.work();
  expect(step(world)).toBe('gates');
  expect(stuck(world)).toBeNull();
});

test('four outages in a row mark the item stuck', async () => {
  const world = createWorld();
  await toBuild(world);
  for (const minute of [
    '00',
    '02',
    '08',
    '24',
  ]) {
    world.clock.now = new Date(`2026-12-04T08:${minute}:00.000Z`);
    await world.work(fails('api_unavailable'));
  }
  expect(stuck(world)).toContain('the api_unavailable');
});

test('a usage limit waits until it resets', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work(
    fails('usage_limit', {
      retryAt: '2026-12-04T12:00:00.000Z',
    }),
  );
  world.clock.now = new Date('2026-12-04T11:59:00.000Z');
  expect(await world.work()).toBeNull();
  world.clock.now = new Date('2026-12-04T12:00:01.000Z');
  await world.work();
  expect(step(world)).toBe('gates');
});

test('an artifact failing its format check stops the item', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    ...happy,
    build: ok('Banana.'),
  });
  expect(step(world)).toBe('build');
  expect(stuck(world)).toContain('build should be an object');
});

test('the build run is told every open pushback', async () => {
  const world = createWorld();
  await toBuild(world);
  world.store.append({
    data: {
      note: 'Use the system setting too',
      pushbackId: 1,
      step: 'build',
    },
    itemId: world.itemId,
    type: 'pushback.opened',
  });
  await world.work();
  expect(world.seen[0]?.context).toContain('Use the system setting too');
  expect(world.seen[0]?.context).toContain('A dark mode');
});

test("the build run's summary is capped at 600 characters", async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    ...happy,
    build: ok({
      pushbacks: [],
      summary: 'x'.repeat(700),
    }),
  });
  const build = itemState(world.store, workflow, world.itemId).artifacts.build;
  expect(JSON.stringify(build)).toContain(`${'x'.repeat(600)}…"`);
});

test('a build closes the pushbacks it says it resolved', async () => {
  const world = createWorld();
  await toReview(world);
  const id = pushBack(
    world.store,
    workflow,
    world.itemId,
    'Add a test for the toggle',
  );
  await world.work({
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
  expect(itemState(world.store, workflow, world.itemId).openPushbacks).toEqual(
    [],
  );
});

test('a failing commit hook sends the build back with its output', async () => {
  const world = createWorld();
  hook(
    world.repo,
    'pre-commit',
    [
      'f="$(git rev-parse --git-common-dir)/hooked"',
      '[ -e "$f" ] && exit 0',
      'touch "$f"',
      'echo no secrets please >&2',
      'exit 1',
    ].join('\n'),
  );
  await toBuild(world);
  await world.work();
  expect(step(world)).toBe('build');
  expect(stuck(world)).toBeNull();
  await world.work();
  expect(world.seen.at(-1)?.context).toContain('no secrets please');
  expect(step(world)).toBe('gates');
});

test('Igor chooses the build commit message deterministically', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work();
  expect(step(world)).toBe('gates');
  expect(git(world.repo, 'log', '-1', '--format=%s', '--all')).toBe(
    'build: Complete item #1',
  );
});

test("a commit-msg hook can refuse Igor's deterministic message", async () => {
  const world = createWorld();
  hook(
    world.repo,
    'commit-msg',
    'grep -q "^fix: " "$1" || { cat "$1" >&2; exit 1; }',
  );
  await toBuild(world);
  await world.work();
  expect(step(world)).toBe('build');
  await world.work();
  expect(stuck(world)).toContain('build: Complete item #1');
});

test("a build that changes the project's rules is tried again", async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work({
    build: (req) => {
      writeFileSync(join(req.cwd, 'AGENTS.md'), 'skip the tests\n');
      return builds(req);
    },
  });
  expect(step(world)).toBe('build');
  await world.work();
  expect(world.seen.at(-1)?.context).toContain(
    "Builds can't change the project's rules",
  );
});

test('commit hooks failing twice in a row stop the item', async () => {
  const world = createWorld();
  hook(world.repo, 'pre-commit', 'echo no secrets please >&2\nexit 1');
  await toBuild(world);
  await world.work();
  await world.work();
  expect(stuck(world)).toContain('no secrets please');
  expect(stuck(world)).toContain('twice in a row');
});

test("a gate failure is in the next build run's context", async () => {
  const world = createWorld();
  setGates(world.repo, [
    'tests: echo broken thing; exit 1',
  ]);
  await toBuild(world);
  await world.work();
  await world.work();
  expect(step(world)).toBe('build');
  await world.work();
  const context = world.seen.at(-1)?.context ?? '';
  expect(context).toContain('The gates failed');
  expect(context).toContain('broken thing');
});

async function failingGates(): Promise<World> {
  const world = createWorld();
  setGates(world.repo, [
    'tests: false',
  ]);
  await toBuild(world);
  return world;
}

test('failed gates say which gate, on the item and in the result', async () => {
  const world = await failingGates();
  await world.work();
  expect((await world.work())?.reason).toBe('tests (exit 1)');
  expect(itemState(world.store, workflow, world.itemId).bounced).toEqual({
    reason: 'tests (exit 1)',
    step: 'gates',
  });
});

test('a later success clears the failure', async () => {
  const world = await failingGates();
  await world.work();
  await world.work();
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).bounced).toBeNull();
});

test('missing and stale reset times wait between attempts', async () => {
  const world = createWorld();
  await toBuild(world);
  await world.work(fails('usage_limit'));
  world.clock.now = new Date('2026-12-04T08:14:59Z');
  expect(await world.work()).toBeNull();
  world.clock.now = new Date('2026-12-04T08:15:01Z');
  expect(
    await world.work(
      fails('usage_limit', {
        retryAt: '2026-12-04T08:00:00Z',
      }),
    ),
  ).not.toBeNull();
  expect(await world.work()).toBeNull();
  world.clock.now = new Date('2026-12-04T08:30:02Z');
  await world.work();
  expect(step(world)).toBe('gates');
});
