import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { itemState, move } from '../item/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { git } from '../testing/index.ts';
import type { World } from './world.ts';
import { step, workflow as w, createWorld as world } from './world.ts';

function withEvidence(x: World, check = 'grep -q "on \\`$1\\`" "$0"'): void {
  const file = join(x.repo, '.igor', 'config.json');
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

async function toPr(x: World): Promise<void> {
  await x.work();
  move(x.store, w, x.itemId, 'approve');
  for (let i = 0; i < 3; i += 1) {
    await x.work();
  }
}

function checksSay(x: World, bucket: string): void {
  x.gh.reply(
    'pr checks',
    JSON.stringify([
      {
        bucket,
        name: 'check',
      },
    ]),
  );
}

function edits(x: World): string[] {
  return x.gh
    .calls()
    .filter((c) => c.args[1] === 'edit')
    .map((c) => c.stdin);
}

test('with evidence, the PR body is the evidence once CI passes', async () => {
  const x = world();
  withEvidence(x);
  await toPr(x);
  await x.work();
  const create = x.gh.calls().find((c) => c.args[1] === 'create');
  expect(create?.stdin).toBe('⏳ Evidence and CI are running.');
  const sha = git(x.repo, 'rev-parse', '--short=7', 'igor/1-add-a-dark-mode');
  const body = edits(x).at(-1) ?? '';
  expect(body).toContain(
    '## Evidence origin/main..origin/igor/1-add-a-dark-mode',
  );
  const checks = 'https://github.com/someone/repo/pull/1/checks';
  expect(body).toContain(`✅ \`check\` pass on \`${sha}\`: ${checks}`);
  expect(step(x)).toBe('review');
});

test('while CI runs the PR waits at pr', async () => {
  const x = world();
  withEvidence(x);
  await toPr(x);
  checksSay(x, 'pending');
  await x.work();
  expect(step(x)).toBe('pr');
  expect(itemState(x.store, w, x.itemId).stuck).toBeNull();
  expect(edits(x)).toEqual([]);
});

test('failing CI sends the item back to build', async () => {
  const x = world();
  withEvidence(x);
  await toPr(x);
  checksSay(x, 'fail');
  await x.work();
  expect(step(x)).toBe('build');
});

test('a body the check refuses stops the item', async () => {
  const x = world();
  withEvidence(x, 'echo "no size line" >&2; exit 1');
  await toPr(x);
  await x.work();
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
    'pr run failed: the body check refused it: no size line',
  );
});

test('CI that passes on a later visit reuses the open PR', async () => {
  const x = world();
  withEvidence(x);
  await toPr(x);
  checksSay(x, 'pending');
  await x.work();
  checksSay(x, 'pass');
  x.clock.now = new Date(x.clock.now.getTime() + 120_000);
  await x.work();
  expect(x.gh.calls().filter((c) => c.args[1] === 'create')).toHaveLength(1);
  expect(step(x)).toBe('review');
});

test('checks Igor cannot read stop the item at pr', async () => {
  const x = world();
  withEvidence(x);
  await toPr(x);
  x.gh.reply('pr checks', 'HTTP 502: bad gateway', 1);
  await x.work();
  expect(itemState(x.store, w, x.itemId).stuck).toBe(
    'pr run failed: HTTP 502: bad gateway',
  );
});
