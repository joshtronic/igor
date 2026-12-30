import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planFiles, plansDir } from './plans.ts';

test("an item's plans live under the state dir", () => {
  expect(plansDir('/state', '7')).toBe('/state/plans/7');
});

test('plan files are the markdown files, in name order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-plans-'));
  writeFileSync(join(dir, 'b.md'), 'B');
  writeFileSync(join(dir, 'a.md'), 'A');
  writeFileSync(join(dir, 'notes.txt'), 'skip');
  expect(Object.entries(planFiles(dir))).toEqual([
    [
      'a.md',
      'A',
    ],
    [
      'b.md',
      'B',
    ],
  ]);
  expect(planFiles(join(dir, 'gone'))).toEqual({});
});
