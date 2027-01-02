import { expect, test } from 'bun:test';
import { next } from './queue.ts';

test('queue baseline 1', () => {
  expect(
    next([
      {
        blocked: false,
        id: 2,
        priority: 1,
      },
    ]),
  ).toEqual(2);
});
