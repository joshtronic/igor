import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { createWorld, step, workflow } from './world.ts';

function withEvidence(
  world: World,
  check = 'grep -q "on \\`$1\\`" "$0"',
): void {
  const file = join(world.repo, '.igor', 'config.json');
  const cfg = parseJson(readFileSync(file, 'utf8'), file);
  writeFileSync(
    file,
    JSON.stringify({
      ...(isRecord(cfg) ? cfg : {}),
      bodyCheck: [
        'sh',
        '-c',
        check,
        '{file}',
        '{sha}',
      ],
      evidence: [
        'sh',
        '-c',
        'echo "## Evidence $0..$1"',
        '{base}',
        '{head}',
      ],
    }),
  );
}

async function toPr(world: World): Promise<void> {
  await world.work();
  move(world.store, workflow, world.itemId, 'approve');
  for (let index = 0; index < 3; index += 1) {
    await world.work();
  }
}

function checksSay(world: World, bucket: string): void {
  world.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket,
        name: 'check',
      },
    ]),
  );
}

function edits(world: World): string[] {
  return world.gh
    .calls()
    .filter((c) => c.args[1] === 'edit')
    .map((c) => c.stdin);
}

test('with evidence, the PR body is the evidence once CI passes', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  await world.work();
  const create = world.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.stdin).toBe('⏳ Evidence and CI are running.');
  const sha = git(
    world.repo,
    'rev-parse',
    '--short=7',
    'igor/1-add-a-dark-mode',
  );
  const body = edits(world).at(-1) ?? '';
  expect(body).toContain(
    '## Evidence origin/main..origin/igor/1-add-a-dark-mode',
  );
  const checks = 'https://github.com/someone/repo/pull/1/checks';
  expect(body).toContain(`✅ \`check\` pass on \`${sha}\`: ${checks}`);
  expect(step(world)).toBe('review');
});

test('while CI runs the PR waits at pr', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'pending');
  await world.work();
  expect(step(world)).toBe('pr');
  expect(itemState(world.store, workflow, world.itemId).stuck).toBeNull();
  expect(edits(world)).toEqual([]);
});

test('failing CI sends the item back to build', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'fail');
  await world.work();
  expect(step(world)).toBe('build');
});

test('a body the check refuses stops the item', async () => {
  const world = createWorld();
  withEvidence(world, 'echo "no size line" >&2; exit 1');
  await toPr(world);
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'pr run failed: the body check refused it: no size line',
  );
});

test('CI that passes on a later visit reuses the open PR', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  checksSay(world, 'pending');
  await world.work();
  checksSay(world, 'pass');
  world.clock.now = new Date(world.clock.now.getTime() + 120_000);
  await world.work();
  expect(world.gh.calls().filter((c) => c.args[1] === 'create')).toHaveLength(
    1,
  );
  expect(step(world)).toBe('review');
});

test('checks Igor cannot read stop the item at pr', async () => {
  const world = createWorld();
  withEvidence(world);
  await toPr(world);
  world.gh.reply('pr checks', 'HTTP 502: bad gateway', 1);
  await world.work();
  expect(itemState(world.store, workflow, world.itemId).stuck).toBe(
    'pr run failed: HTTP 502: bad gateway',
  );
});
