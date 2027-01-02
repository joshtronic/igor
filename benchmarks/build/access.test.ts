import { expect, test } from 'bun:test';
import { isAllowed } from './access.ts';

test('access baseline 1', () => {
  expect(
    isAllowed(
      [
        {
          active: true,
          role: 'edit',
          workspace: 'a',
        },
      ],
      'a',
      'edit',
    ),
  ).toEqual(true);
});
