import { expect, test } from 'bun:test';
import { copiesIn, tokensOf } from './clones.ts';

const body = Array.from(
  {
    length: 12,
  },
  (_, i) => `    total = total + price[${i}] * count;\n`,
).join('');

function linesTo(last: number): number[] {
  return Array.from(
    {
      length: last,
    },
    (_, i) => i + 1,
  );
}

test('tokens are words, numbers, strings and symbols, with their line', () => {
  expect(
    tokensOf('a = "x y"\n  b(1.5)').map((t) => [
      t.text,
      t.line,
    ]),
  ).toEqual([
    [
      'a',
      1,
    ],
    [
      '=',
      1,
    ],
    [
      '"x y"',
      1,
    ],
    [
      'b',
      2,
    ],
    [
      '(',
      2,
    ],
    [
      '1.5',
      2,
    ],
    [
      ')',
      2,
    ],
  ]);
});

test('a block the change adds that exists elsewhere is one copy', () => {
  const files = new Map([
    [
      'new.py',
      `def fresh():\n${body}`,
    ],
    [
      'old.py',
      `def stale():\n${body}`,
    ],
  ]);
  const added = new Map([
    [
      'new.py',
      linesTo(13),
    ],
  ]);
  expect(copiesIn(files, added)).toEqual([
    {
      at: 'new.py:1',
      from: 'old.py:1',
    },
  ]);
});

test('two added copies of a block are reported once', () => {
  const files = new Map([
    [
      'a.py',
      body,
    ],
    [
      'b.py',
      body,
    ],
  ]);
  const added = new Map([
    [
      'a.py',
      linesTo(12),
    ],
    [
      'b.py',
      linesTo(12),
    ],
  ]);
  expect(copiesIn(files, added)).toEqual([
    {
      at: 'a.py:1',
      from: 'b.py:1',
    },
  ]);
});

test('a fresh stretch between two copies splits them', () => {
  const fresh = Array.from(
    {
      length: 60,
    },
    (_, i) => `w${i}`,
  ).join(' ');
  const other = body.replaceAll('count', 'qty');
  const files = new Map([
    [
      'new.py',
      `${body}${fresh}\n${other}`,
    ],
    [
      'old.py',
      `${body}${other}`,
    ],
  ]);
  expect(
    copiesIn(
      files,
      new Map([
        [
          'new.py',
          linesTo(25),
        ],
      ]),
    ),
  ).toEqual([
    {
      at: 'new.py:1',
      from: 'old.py:1',
    },
    {
      at: 'new.py:14',
      from: 'old.py:13',
    },
  ]);
});

test('code the change did not add is not reported', () => {
  const files = new Map([
    [
      'new.py',
      body,
    ],
    [
      'old.py',
      body,
    ],
  ]);
  expect(copiesIn(files, new Map())).toEqual([]);
});
