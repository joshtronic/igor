import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { createItem, itemState, move, slicesOf } from './index.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function sliceSpec(goal: string): Record<string, unknown> {
  return {
    goal,
    doneWhen: [
      `${goal} works`,
    ],
    tests: [],
    tier: 'low',
  };
}

function splitAtApprove(): number {
  const s = scratch.store();
  const id = createItem(s, scratch.projectId(), 'Dark mode everywhere');
  s.append({
    data: {
      artifact: {
        ...sliceSpec('Dark mode everywhere'),
        slices: [
          {
            files: [
              'src/theme.ts',
            ],
            spec: sliceSpec('The theme'),
            title: 'Add the dark theme',
          },
          {
            files: [
              'src/settings.ts',
            ],
            spec: sliceSpec('The setting'),
            title: 'Let each user pick it',
          },
        ],
      },
      step: 'shape',
    },
    itemId: id,
    type: 'artifact.settled',
  });
  move(s, w, id, 'success');
  return id;
}

test('approving a split makes the other slices, each after the last', () => {
  const s = scratch.store();
  const id = splitAtApprove();
  move(s, w, id, 'approve');
  const first = itemState(s, w, id);
  expect(first.step).toBe('build');
  expect(first.artifacts.spec).toMatchObject({
    ...sliceSpec('The theme'),
    files: [
      'src/theme.ts',
    ],
  });
  const second = itemState(s, w, id + 1);
  expect(second.title).toBe('Let each user pick it');
  expect(second.step).toBe('build');
  expect(second.after).toBe(id);
  expect(second.artifacts.spec).toMatchObject(sliceSpec('The setting'));
});

test('pushing back on a split makes no slices', () => {
  const s = scratch.store();
  const id = splitAtApprove();
  const before = s.items().length;
  move(s, w, id, 'pushback');
  expect(s.items()).toHaveLength(before);
});

test('a malformed slice is left out, and missing files are none', () => {
  const slices = slicesOf({
    slices: [
      {
        title: 3,
      },
      {
        spec: {},
        title: 'Fine',
      },
    ],
  });
  expect(slices).toEqual([
    {
      files: [],
      spec: {
        files: [],
      },
      title: 'Fine',
    },
  ]);
});
