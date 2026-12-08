import { expect, test } from 'bun:test';
import { demoSource, demoView, statusOf, tick } from './demo.ts';

test('the demo has items in every state', () => {
  const statuses = new Set(demoView().cards.map((c) => c.status));
  expect(
    [
      ...statuses,
    ].sort(),
  ).toEqual([
    'abandoned',
    'checking',
    'done',
    'queued',
    'shelved',
    'stuck',
    'waiting',
    'working',
  ]);
});

test('ticking advances the frame', () => {
  let view = demoView();
  for (let i = 0; i < 12; i += 1) {
    view = tick(view);
  }
  expect(view.frame).toBe(12);
  expect(view.cards).toEqual(demoView().cards);
});

test('waiting items do not change as time passes', () => {
  const view = demoView();
  const ticked = tick(view);
  expect(ticked.cards.filter((c) => c.status === 'waiting')).toEqual(
    view.cards.filter((c) => c.status === 'waiting'),
  );
});

test('an unknown status in the demo data is refused', () => {
  expect(() => statusOf('napping')).toThrow(
    '[center] demo card has an unknown status napping',
  );
});

test('the demo source answers every action with a TODO', () => {
  const source = demoSource();
  const view = source.view();
  expect(view).toEqual(demoView());
  expect(source.reload(view)).toBe(view);
  expect(
    source.act({
      itemId: 9,
      kind: 'approve',
    }),
  ).toBe('TODO: approving uses a real store: run igor');
  expect(
    source.act({
      kind: 'quit',
    }),
  ).toBe('');
});
