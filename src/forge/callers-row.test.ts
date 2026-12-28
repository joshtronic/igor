import { expect, test } from 'bun:test';
import { prBody } from './index.ts';

test('the callers row lists who names each changed function', () => {
  const many = Array.from(
    {
      length: 7,
    },
    (_, i) => `a.py:${i + 1}`,
  );
  const rows = [
    [
      {
        at: many,
        name: 'total',
      },
      {
        at: [],
        name: 'other',
      },
    ],
    [],
  ].map((callers) =>
    prBody(1, {
      proof: {
        callers,
      },
    })
      .split('\n')
      .find((line) => line.startsWith('| Callers')),
  );
  expect(rows).toEqual([
    '| Callers (matching by name) | total: a.py:1, a.py:2, a.py:3, a.py:4, '
      + 'a.py:5 +2 more · other: none |',
    '| Callers (matching by name) | no changed functions |',
  ]);
});
