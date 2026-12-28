import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import { callersIn, changedFunctions, nameIn } from './callers.ts';

test('the function name is read from a hunk header in any language', () => {
  expect(
    [
      'export function total(items) {',
      'def total(self, items):',
      'func (s *Cart) Total(items []Item) int {',
      'class Cart:',
    ].map(nameIn),
  ).toEqual([
    'total',
    'total',
    'Total',
    undefined,
  ]);
});

test('callers are the lines that name a changed function', () => {
  const repo = scratchRepo();
  writeFileSync(
    join(repo, 'cart.py'),
    'def total(items):\n    return 1\n\n\ndef other():\n    pass\n',
  );
  writeFileSync(
    join(repo, 'shop.py'),
    'from cart import total\nprint(total([]))\n',
  );
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'base');
  git(repo, 'checkout', '-qb', 'feature');
  writeFileSync(
    join(repo, 'cart.py'),
    'def total(items):\n    return 2\n\n\ndef other():\n    pass\n',
  );
  git(repo, 'commit', '-qam', 'feature');
  const named = changedFunctions(repo, 'main', 'feature');
  expect([
    ...named,
  ]).toEqual([
    [
      'total',
      'def total(items):',
    ],
  ]);
  expect(callersIn(repo, named)).toEqual([
    {
      at: [
        'shop.py:1',
        'shop.py:2',
      ],
      name: 'total',
    },
  ]);
});
