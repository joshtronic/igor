import { expect, test } from 'bun:test';
import { scratchStore } from '../testing/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import {
  abandon,
  createItem,
  itemState,
  move,
  noteInterrupted,
  retry,
} from './index.ts';

const scratch = scratchStore();

const workflow = changeWorkflow;

function atBuild(): number {
  const id = createItem(scratch.store(), scratch.projectId(), 'Dark mode');
  move(scratch.store(), workflow, id, 'success');
  move(scratch.store(), workflow, id, 'approve');
  move(scratch.store(), workflow, id, 'go');
  return id;
}

function append(id: number, type: string, data: unknown): void {
  scratch.store().append({
    data,
    type,
    itemId: id,
  });
}

function started(id: number): void {
  append(id, 'run.started', {
    step: 'build',
  });
}

function types(id: number): string[] {
  return scratch
    .store()
    .events({
      itemId: id,
    })
    .map((e) => e.type);
}

function stuck(id: number): string | null {
  return itemState(scratch.store(), workflow, id).stuck;
}

function interrupt(id: number): void {
  started(id);
  noteInterrupted(scratch.store(), workflow, id);
}

test('a run started and never recorded is noted as interrupted once', () => {
  const id = atBuild();
  interrupt(id);
  noteInterrupted(scratch.store(), workflow, id);
  expect(types(id).slice(-2)).toEqual([
    'run.started',
    'run.interrupted',
  ]);
  expect(stuck(id)).toBeNull();
});

test('a second interruption in a row leaves the item stuck', () => {
  const id = atBuild();
  interrupt(id);
  interrupt(id);
  expect(stuck(id)).toBe('build run interrupted twice');
  retry(scratch.store(), workflow, id, 'the server rebooted');
  expect(stuck(id)).toBeNull();
});

test('a run that finishes between interruptions resets the count', () => {
  const id = atBuild();
  interrupt(id);
  started(id);
  append(id, 'run.recorded', {
    result: {
      ok: false,
      reason: 'api down',
      waitUntil: '2026-12-04T09:00:00.000Z',
    },
    step: 'build',
  });
  interrupt(id);
  expect(stuck(id)).toBeNull();
});

test('replay alone never infers an interruption from an old log', () => {
  const id = atBuild();
  started(id);
  expect(itemState(scratch.store(), workflow, id)).toMatchObject({
    step: 'build',
    stuck: null,
  });
  expect(types(id).at(-1)).toBe('run.started');
});

test('an abandoned run is not an interrupted one', () => {
  const id = atBuild();
  started(id);
  abandon(scratch.store(), id, {
    deleteBranch: false,
    isOnOrigin: false,
    reason: 'not now',
  });
  noteInterrupted(scratch.store(), workflow, id);
  expect(types(id).at(-1)).toBe('item.abandoned');
});

test('a malformed run.interrupted event throws', () => {
  const id = atBuild();
  append(id, 'run.interrupted', {});
  expect(() => stuck(id)).toThrow('has a malformed run.interrupted event');
});
