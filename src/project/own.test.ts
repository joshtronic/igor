import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { readConfig } from './index.ts';

test("Igor's own config file is valid", () => {
  const config = readConfig(join(import.meta.dir, '..', '..'));
  expect(config.gates.length).toBeGreaterThan(0);
  expect(config.evidence?.length).toBeGreaterThan(0);
  expect(config.bodyCheck?.length).toBeGreaterThan(0);
});
