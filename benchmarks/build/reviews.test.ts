import { expect, test } from 'bun:test';
import { decision } from './reviews.ts';

test('reviews baseline 1', () => {
  expect(
    decision(
      [
        {
          sha: 'a',
          state: 'APPROVED',
        },
      ],
      'a',
    ),
  ).toEqual('APPROVED');
});
