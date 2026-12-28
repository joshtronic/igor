import { expect, test } from 'bun:test';
import { move, settle } from '../item/index.ts';
import type { Outcome } from '../workflow/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Setup } from './bench.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';

function walk(setup: Setup, ...outcomes: Outcome[]): void {
  for (const outcome of outcomes) {
    move(setup.store, changeWorkflow, setup.itemId, outcome);
  }
}

async function promptOf(setup: Setup): Promise<string> {
  await openSession(
    {
      bin: setup.bin,
      permissions: 'auto',
      stateDir: setup.stateDir,
      store: setup.store,
      workflow: changeWorkflow,
    },
    setup.itemId,
  );
  return (setup.calls()[0] ?? []).join('\n');
}

const toGrade: Outcome[] = [
  'success',
  'approve',
  'go',
  'success',
  'success',
  'success',
];

test('a stuck item opens with why, the notes and a way out', async () => {
  const setup = createSetup('true');
  walk(setup, ...toGrade);
  settle(setup.store, changeWorkflow, setup.itemId, {
    grade: 'B',
    lenses: [
      {
        grade: 'B',
        lens: 'security',
        notes: [
          {
            file: 'a.ts',
            line: 3,
            note: 'it leaks',
          },
        ],
      },
    ],
  });
  setup.store.append({
    data: {
      result: {
        ok: false,
        outcome: 'no_a',
        reason: 'no A after 2 rounds',
      },
      step: 'grade',
    },
    itemId: setup.itemId,
    type: 'run.recorded',
  });
  const prompt = await promptOf(setup);
  expect(prompt).toContain(
    `#${setup.itemId} "Reminders" needs you: grade run failed: no A after 2`,
  );
  expect(prompt).toContain('- security, a.ts:3: it leaks');
  expect(prompt).toContain('git diff origin/main...HEAD');
  expect(prompt).toContain(`igor retry ${setup.itemId}`);
});

test('an item at review opens with its PR and both answers', async () => {
  const setup = createSetup('true');
  walk(setup, ...toGrade, 'success');
  settle(setup.store, changeWorkflow, setup.itemId, {
    number: 4,
    url: 'https://github.com/o/r/pull/4',
  });
  walk(setup, 'success');
  const prompt = await promptOf(setup);
  expect(prompt).toContain(
    'is waiting on your review (https://github.com/o/r/pull/4)',
  );
  expect(prompt).toContain(`igor approve ${setup.itemId}`);
  expect(prompt).toContain(`igor push ${setup.itemId}`);
});
