import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { igorVersion } from './index.ts';

test('an installed copy of Igor goes by its package version', () => {
  const root = mkdtempSync(join(tmpdir(), 'igor-release-'));
  writeFileSync(join(root, 'package.json'), '{ "version": "1.2.3" }\n');
  expect(igorVersion(root)).toBe('1.2.3');
});
