import { expect, test } from 'bun:test';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function approvable(): number {
  return itemAt(scratch, w, [
    'success',
  ]);
}

function source(): ReturnType<typeof storeSource> {
  return storeSource(scratch.store(), w);
}

function cards(): ReturnType<ReturnType<typeof storeSource>['view']>['cards'] {
  return source().view().cards;
}

test('an abandoned item is finished, with its reason as the note', () => {
  const id = approvable();
  scratch.store().append({
    data: {
      deleteBranch: false,
      reason: 'not now',
    },
    itemId: id,
    type: 'item.abandoned',
  });
  const s = source();
  expect(cards().find((c) => c.id === id)).toMatchObject({
    note: 'abandoned: not now',
    status: 'abandoned',
  });
  const done = {
    ...s.view(),
    pane: 'done' as const,
  };
  expect(s.reload(done).cards.some((c) => c.id === id)).toBe(true);
});

test('abandoning goes through the command center it was given', () => {
  const id = approvable();
  const asked: unknown[] = [];
  const given = storeSource(scratch.store(), w, {
    abandon: (itemId, reason, deleteBranch): string => {
      asked.push([
        itemId,
        reason,
        deleteBranch,
      ]);
      return `#${itemId} abandoned`;
    },
  });
  const action = {
    deleteBranch: true,
    itemId: id,
    kind: 'abandon' as const,
    text: 'not now',
  };
  expect(given.act(action)).toBe(`#${id} abandoned`);
  expect(asked).toEqual([
    [
      id,
      'not now',
      true,
    ],
  ]);
  expect(source().act(action)).toBe(
    'abandoning works only in the real command center',
  );
});
