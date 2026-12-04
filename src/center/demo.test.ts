import { expect, test } from 'bun:test';
import { demoSource, demoView, statusOf, tick } from './demo.ts';
import { running } from './view.ts';

test('the demo has items in every state', () => {
  const statuses = new Set(demoView().cards.map((c) => c.status));
  expect(
    [
      ...statuses,
    ].sort(),
  ).toEqual([
    'done',
    'stuck',
    'waiting',
    'working',
  ]);
});

test('ticking advances the frame and grows running items’ output', () => {
  let view = demoView();
  const before = running(view).map((c) => c.detail.length);
  for (let i = 0; i < 12; i += 1) {
    view = tick(view);
  }
  expect(view.frame).toBe(12);
  const after = running(view).map((c) => c.detail.length);
  expect(after.every((n, i) => n === (before[i] ?? 0) + 1)).toBe(true);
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
