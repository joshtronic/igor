import { expect, test } from 'bun:test';
import { changedCoverage, hitsOf } from './coverage.ts';

const lcov = [
  'TN:',
  'SF:/repo/src/a.ts',
  'DA:1,3',
  'DA:2,0',
  'end_of_record',
  'SF:src/b.ts',
  'DA:7,1',
  'end_of_record',
].join('\n');

const cobertura = `<?xml version="1.0" ?>
<coverage>
  <sources><source>/repo</source></sources>
  <packages><package><classes>
    <class name="a" filename="src/a.py">
      <lines>
        <line number="1" hits="2"/>
        <line number="2" hits="0"/>
      </lines>
    </class>
  </classes></package></packages>
</coverage>`;

test('LCOV hits are read per file, relative to the repo', () => {
  const hits = hitsOf(lcov, '/repo');
  expect(hits.get('src/a.ts')?.get(2)).toBe(0);
  expect(hits.get('src/b.ts')?.get(7)).toBe(1);
});

test('Cobertura hits are read per file, under their source', () => {
  const hits = hitsOf(cobertura, '/repo');
  expect(hits.get('src/a.py')?.get(1)).toBe(2);
  expect(hits.get('src/a.py')?.get(2)).toBe(0);
});

test('only changed lines the report tracks count', () => {
  const hits = hitsOf(lcov, '/repo');
  const added = new Map([
    [
      'src/a.ts',
      [
        1,
        2,
        3,
      ],
    ],
    [
      'README.md',
      [
        1,
      ],
    ],
  ]);
  expect(changedCoverage(hits, added)).toEqual({
    covered: 1,
    tracked: 2,
  });
});
