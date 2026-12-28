import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeEngine, fakeEngine } from '../engine/index.ts';
import { itemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';
import { writeModel } from '../machine/index.ts';
import { reviewModel } from './grade.ts';
import type { Script, World } from './world.ts';
import {
  createWorld,
  graded,
  happy,
  lastMove,
  ok,
  step,
  stuck,
  toBuild,
  workflow,
} from './world.ts';

const leaky: Script = {
  ...happy,
  'grade-security': ok({
    grade: 'B',
    notes: [
      {
        file: 'feature.txt',
        line: 1,
        note: 'it leaks the theme',
      },
    ],
  }),
};

async function toGrade(world: World): Promise<void> {
  await toBuild(world);
  for (let i = 0; i < 3; i += 1) {
    await world.work();
  }
  expect(step(world)).toBe('grade');
}

test('three reviewers grade a copy of the branch, one lens each', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work();
  const asked = world.seen.slice(-3);
  expect(asked.map((r) => r.step).sort()).toEqual([
    'grade-correctness',
    'grade-fit',
    'grade-security',
  ]);
  expect(asked[0]?.cwd).toBe(join(world.stateDir, 'worktrees', '1-review'));
  expect(asked[0]?.context).toContain('Your lens: correctness.');
  expect(asked[0]?.context).toContain(
    'Proof found no new tests: a code change without them is a finding.',
  );
  expect(step(world)).toBe('pr');
  expect(
    itemState(world.store, workflow, world.itemId).artifacts.grade,
  ).toMatchObject({
    grade: 'A',
  });
});

test('the lowest grade wins, and a B goes back with its notes', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work(leaky);
  expect(step(world)).toBe('build');
  expect(lastMove(world)).toContain('"by":"reviewer"');
  await world.work();
  expect(world.seen.at(-1)?.context).toContain(
    '- security, feature.txt:1: it leaks the theme',
  );
});

test('a second round without an A needs you', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work(leaky);
  for (let i = 0; i < 4; i += 1) {
    await world.work(leaky);
  }
  expect(step(world)).toBe('grade');
  expect(stuck(world)).toBe(
    'grade run failed: no A after 2 rounds; graded B with 1 notes',
  );
});

test('a reviewer that crashes stops the grade', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work({
    'grade-fit': (req) => ({
      log: req.logPath,
      reason: 'it fell over',
      result: 'crash',
    }),
  });
  expect(stuck(world)).toBe('grade run failed: crash: it fell over');
});

test('a grade outside A to F stops the grade', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work({
    ...graded('E'),
  });
  expect(stuck(world)).toContain('grade.grade should be one of A, B');
});

test('Claude reviews on Opus; other engines use their own model', () => {
  expect(
    reviewModel(
      claudeEngine({
        permissions: 'auto',
        tokenFile: '/nowhere',
      }),
    ),
  ).toBe('opus');
  expect(reviewModel(fakeEngine({}))).toBeUndefined();
});

test("the machine's models build, review and are recorded", async () => {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-models-'));
  writeModel(configDir, 'build', 'ollama/qwen3:8b');
  writeModel(configDir, 'review', 'github-copilot/gpt-5');
  const world = createWorld({
    configDir,
  });
  await toGrade(world);
  await world.work();
  const models = world.seen.map((req) => `${req.step} ${req.model}`);
  expect(models).toContain('build ollama/qwen3:8b');
  expect(models).toContain('grade-fit github-copilot/gpt-5');
  const run = world.store
    .events({
      itemId: world.itemId,
    })
    .find((e) => e.type === 'run.recorded');
  const made =
    isRecord(run?.data) && isRecord(run.data.made) ? run.data.made : {};
  expect(made.model).toBe('ollama/qwen3:8b');
});
