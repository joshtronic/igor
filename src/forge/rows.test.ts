import { expect, test } from 'bun:test';
import { visualRow } from './rows.ts';

test('the visual row counts pages, or says why a side has none', () => {
  const shot = {
    file: '/logs/1.png',
    page: '/',
  };
  expect(
    [
      {
        base: [
          shot,
        ],
        head: [
          shot,
        ],
      },
      {
        base: 'the browser closed its connection',
        head: [
          shot,
        ],
      },
      'no run gate in AGENTS.md',
      undefined,
    ].map(visualRow),
  ).toEqual([
    'before and after of 1 page, below',
    'before: the browser closed its connection · after: 1 page',
    'no run gate in AGENTS.md',
    undefined,
  ]);
});
