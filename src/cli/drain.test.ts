import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { endDrain, isDraining, startDrain } from './drain.ts';
import { started } from './world.ts';

test('a draining worker stops before its next step', async () => {
  const cli = await started();
  mkdirSync(cli.stateDir, {
    recursive: true,
  });
  startDrain(cli.stateDir);
  expect(isDraining(cli.stateDir)).toBe(true);
  const ran = await cli.run('work', '--project', basename(cli.repo));
  expect(ran.code).toBe(0);
  expect(ran.out).toBe('draining: stopped between steps');
  endDrain(cli.stateDir);
  expect(isDraining(cli.stateDir)).toBe(false);
  expect((await cli.run('work', '--once')).out).not.toContain('draining');
});
