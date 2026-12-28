import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { floorNote, underFloor } from './coverage-floor.ts';

const bunfig = [
  '[test]',
  'coverageThreshold = { functions = 1.0, lines = 0.95 }',
].join('\n');

const table = [
  '--------------------|---------|---------|-------------------',
  'File                | % Funcs | % Lines | Uncovered Line #s',
  '--------------------|---------|---------|-------------------',
  'All files           |  100.00 |   99.57 |',
  ' src/a.ts           |  100.00 |  100.00 | ',
  ' src/made.ts        |  100.00 |   84.21 | 20-22',
  ' src/ship.ts        |   88.89 |   99.15 | 100',
  ' src/near.ts        |  100.00 |   96.00 | 7',
].join('\n');

test('files under the coverage floor are named with their numbers', () => {
  expect(underFloor(table, bunfig)).toEqual([
    '`src/made.ts`: lines 84.21%, under 95% (20-22)',
    '`src/ship.ts`: functions 88.89%, under 100% (100)',
  ]);
});

test('a bunfig with no floor names no files', () => {
  expect(underFloor(table, '[test]\n')).toEqual([]);
});

test("a failed run's note lists what fell under the repo's floor", () => {
  const root = mkdtempSync(join(tmpdir(), 'igor-floor-'));
  expect(floorNote(root, table)).toBe('');
  writeFileSync(join(root, 'bunfig.toml'), bunfig);
  expect(floorNote(root, table)).toStartWith(
    'Under the coverage floor in bunfig.toml:\n\n- `src/made.ts`',
  );
});
