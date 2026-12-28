import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { itemState } from '../item/index.ts';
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
  expect(step(world)).toBe('pr');
  expect(
    itemState(world.store, workflow, world.itemId).artifacts.grade,
  ).toMatchObject({
    grade: 'A',
  });
});

test('the lowest grade wins, and a B goes back to build', async () => {
  const world = createWorld();
  await toGrade(world);
  await world.work(leaky);
  expect(step(world)).toBe('build');
  expect(lastMove(world)).toContain('graded B with 1 notes');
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
