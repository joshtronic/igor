import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ownTmp } from './run-tmp.ts';

test("a test run's temp files stay in its own folder", () => {
  const made = mkdtempSync(join(tmpdir(), 'igor-x-'));
  expect(basename(dirname(made))).toStartWith('igor-tests-');
  expect(process.env.TMPDIR).toBe(dirname(made));
});

test('the folder is gone once the run exits', () => {
  const env: Record<string, string> = {};
  const exits: (() => void)[] = [];
  const run = ownTmp(env, (done) => exits.push(done));
  expect(env.TMPDIR).toBe(run);
  expect(existsSync(run)).toBe(true);
  for (const done of exits) {
    done();
  }
  expect(existsSync(run)).toBe(false);
});
