import { expect, test } from 'bun:test';
import { findClones, tokens } from './clones.ts';

const loop = `function total(list: number[]): number {
  let sum = 0;
  for (const n of list) {
    sum += n * 2;
  }
  return sum;
}
`;

const renamed = `function count(rows: number[]): number {
  let acc = 1;
  for (const row of rows) {
    acc += row * 3;
  }
  return acc;
}
`;

const other = `export const greeting = 'hello';
export const shout = greeting.toUpperCase();
`;

function spots(
  files: Record<string, string>,
  size = 20,
  exact = false,
): string[][] {
  const list = Object.entries(files).map(([file, text]) => ({
    file,
    text,
  }));
  return findClones(list, size, exact).map(({ a, b }) => [
    `${a.file}:${a.start}-${a.end}`,
    `${b.file}:${b.start}-${b.end}`,
  ]);
}

test('a block copied into another file is one clone', () => {
  expect(
    spots({
      'a.ts': loop,
      'b.ts': `const x = 1;\n${loop}`,
    }),
  ).toEqual([
    [
      'a.ts:1-7',
      'b.ts:2-8',
    ],
  ]);
});

test('renamed names and changed literals still match', () => {
  expect(
    spots({
      'a.ts': loop,
      'b.ts': renamed,
    }),
  ).toEqual([
    [
      'a.ts:1-7',
      'b.ts:1-7',
    ],
  ]);
});

test('comments and spacing do not hide a clone', () => {
  const spaced = loop.replace('let sum = 0;', '/* x */\n\n  let sum =  0;');
  expect(
    spots({
      'a.ts': loop,
      'b.ts': spaced,
    }),
  ).toEqual([
    [
      'a.ts:1-7',
      'b.ts:1-9',
    ],
  ]);
});

test('a copy inside the same file is a clone', () => {
  expect(
    spots({
      'a.ts': `${loop}${renamed}`,
    }),
  ).toEqual([
    [
      'a.ts:1-7',
      'a.ts:8-14',
    ],
  ]);
});

test('different code is no clone', () => {
  expect(
    spots({
      'a.ts': loop,
      'b.ts': other,
    }),
  ).toEqual([]);
});

test('a match shorter than the window is no clone', () => {
  expect(
    spots(
      {
        'a.ts': loop,
        'b.ts': renamed,
      },
      200,
    ),
  ).toEqual([]);
});

test('a whole-file clone spans every token in the file', () => {
  const [clone] = findClones(
    [
      {
        file: 'a.ts',
        text: loop,
      },
      {
        file: 'b.ts',
        text: renamed,
      },
    ],
    20,
  );
  expect(clone?.tokens).toBe(tokens(loop).length);
});

test('in exact mode renamed names are no clone', () => {
  expect(
    spots(
      {
        'a.ts': loop,
        'b.ts': renamed,
      },
      20,
      true,
    ),
  ).toEqual([]);
});

test('in exact mode a true copy is a clone', () => {
  expect(
    spots(
      {
        'a.ts': loop,
        'b.ts': loop,
      },
      20,
      true,
    ),
  ).toEqual([
    [
      'a.ts:1-7',
      'b.ts:1-7',
    ],
  ]);
});

test('each repeat in one file points back to the first', () => {
  const twice = `${loop}${loop}${loop}`;
  expect(
    spots({
      'a.ts': twice,
    }),
  ).toEqual([
    [
      'a.ts:1-7',
      'a.ts:8-14',
    ],
    [
      'a.ts:1-7',
      'a.ts:15-21',
    ],
  ]);
});

function imports(prefix: string): string {
  return [
    'a',
    'b',
    'c',
    'd',
    'e',
    'f',
    'g',
    'h',
  ]
    .map((n) => `import { ${prefix}${n} } from './${prefix}${n}.ts';`)
    .join('\n');
}

test('import lists are no clone', () => {
  expect(
    spots({
      'a.ts': imports('x'),
      'b.ts': imports('y'),
    }),
  ).toEqual([]);
});
