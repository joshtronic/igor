import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { piDefault } from './doctor.ts';

test("pi's default model comes from its settings, when they name one", () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-pi-'));
  expect(piDefault(dir)).toBeUndefined();
  writeFileSync(join(dir, 'settings.json'), '{"defaultProvider":"ollama"}');
  expect(piDefault(dir)).toBeUndefined();
  writeFileSync(
    join(dir, 'settings.json'),
    '{"defaultProvider":"ollama","defaultModel":"qwen3:8b"}',
  );
  expect(piDefault(dir)).toBe('ollama/qwen3:8b');
});
