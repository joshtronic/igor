import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratchDir } from '../engine/index.ts';
import { chatExtensions } from './chat-extensions.ts';

test('chat loads only the two bundled extensions when present', () => {
  using root = scratchDir();
  writeFileSync(join(root.path, 'other.ts'), '');
  expect(chatExtensions(root.path)).toEqual([]);
  const retry = join(root.path, 'pi-retry.ts');
  const source = join(root.path, 'pi-source.ts');
  writeFileSync(retry, '');
  writeFileSync(source, '');
  expect(chatExtensions(root.path)).toEqual([
    '-e',
    retry,
    '-e',
    source,
  ]);
});
