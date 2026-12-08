import { expect, test } from 'bun:test';
import { move, setAfter } from '../item/index.ts';
import { itemAt, scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import { storeSource } from './store-source.ts';
import type { Card } from './view.ts';

const scratch = scratchStore();

const w = changeWorkflow;

function notes(cards: Card[]): string[] {
  return cards.filter((c) => c.status === 'queued').map((c) => c.note);
}

test('a queued card says what it waits for', () => {
  const first = itemAt(scratch, w, [
    'success',
  ]);
  const held = itemAt(scratch, w, []);
  setAfter(scratch.store(), w, held, first);
  itemAt(scratch, w, []);
  const up = storeSource(scratch.store(), w).view().cards;
  expect(notes(up)).toEqual([
    `after #${first}`,
    'waiting its turn',
  ]);
  const down = storeSource(scratch.store(), w, {
    isWorkerUp: () => false,
  }).view().cards;
  expect(notes(down)).toEqual([
    `after #${first}`,
    `no worker for ${down[0]?.project}`,
  ]);
});

test('an item the build sent back says it proposes a new spec', () => {
  const id = itemAt(scratch, w, [
    'success',
    'approve',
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
  const card = storeSource(scratch.store(), w)
    .view()
    .cards.find((c) => c.id === id);
  expect(card?.note).toBe('The build proposes a revised spec');
});

test('an item waiting with a split says how many slices', () => {
  const id = itemAt(scratch, w, []);
  scratch.store().append({
    data: {
      artifact: {
        slices: [
          {
            files: [],
            spec: {},
            title: 'One',
          },
          {
            files: [],
            spec: {},
            title: 'Two',
          },
        ],
      },
      step: 'shape',
    },
    itemId: id,
    type: 'artifact.settled',
  });
  move(scratch.store(), w, id, 'success');
  const card = storeSource(scratch.store(), w)
    .view()
    .cards.find((c) => c.id === id);
  expect(card?.note).toBe('Split into 2 slices');
});
