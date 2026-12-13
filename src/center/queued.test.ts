import { expect, test } from 'bun:test';
import { setAfter } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';
import type { Card } from './view.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function notes(cards: Card[]): string[] {
  return cards.filter((c) => c.status === 'queued').map((c) => c.note);
}

test('a queued card says what it waits for', () => {
  const first = itemAt(scratch, workflow, [
    'success',
  ]);
  const held = itemAt(scratch, workflow, [
    'success',
    'approve',
    'go',
  ]);
  setAfter(scratch.store(), workflow, held, first);
  itemAt(scratch, workflow, [
    'success',
    'approve',
    'go',
  ]);
  const up = storeSource(scratch.store(), workflow).view().cards;
  expect(notes(up)).toEqual([
    `after #${first}`,
    'waiting its turn',
  ]);
  const source = storeSource(scratch.store(), workflow, {
    isWorkerUp: () => false,
  });
  const down = source.view().cards;
  expect(source.reload(source.view()).isWorkerUp).toBe(false);
  expect(notes(down)).toEqual([
    `after #${first}`,
    `no worker for ${down[0]?.project}`,
  ]);
});

test('an item the build sent back says it proposes a new spec', () => {
  const id = itemAt(scratch, workflow, [
    'success',
    'approve',
    'go',
  ]);
  scratch.store().append({
    data: {
      artifact: {
        commit: 'feat: start',
        pushbacks: [],
        spec: {
          goal: 'something else',
        },
        summary: 'Started.',
      },
      step: 'build',
    },
    itemId: id,
    type: 'artifact.settled',
  });
  scratch.store().append({
    data: {
      from: 'build',
      outcome: 'revise',
      to: 'approve',
    },
    itemId: id,
    type: 'item.moved',
  });
  const card = storeSource(scratch.store(), workflow)
    .view()
    .cards.find((c) => c.id === id);
  expect(card?.note).toBe('The build proposes a revised spec');
});

test('an approved item waits in the backlog until g starts it', () => {
  const ready = itemAt(scratch, workflow, [
    'success',
    'approve',
  ]);
  const source = storeSource(scratch.store(), workflow);
  expect(source.view().cards.find((c) => c.id === ready)).toMatchObject({
    note: 'Approved · g to start',
    status: 'ready',
  });
  expect(
    source.act({
      itemId: ready,
      kind: 'go',
    }),
  ).toBe(`#${ready} started; now at build`);
});
