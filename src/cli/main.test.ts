import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('an error that escapes igor is logged, with one line on stderr', () => {
  const state = join(mkdtempSync(join(tmpdir(), 'igor-main-')), 'state');
  const ran = Bun.spawnSync(
    [
      'bun',
      join(import.meta.dir, 'main.ts'),
      'session',
      '99',
    ],
    {
      env: {
        ...process.env,
        IGOR_STATE_DIR: state,
      },
    },
  );
  const log = join(state, 'igor.log');
  expect(ran.exitCode).toBe(1);
  expect(ran.stderr.toString()).toBe(
    `igor: [item] no item #99 (logged to ${log})\n`,
  );
  expect(readFileSync(log, 'utf8')).toContain('"area":"item"');
});
