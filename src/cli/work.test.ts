import { expect, test } from 'bun:test';
import { basename } from 'node:path';
import { started } from './world.ts';

test('work --project works only the project it names', async () => {
  const c = await started();
  const ran = await c.run('work', '--once', '--project', basename(c.repo));
  expect(ran.out).toBe('#1 shape: success');
});

test('work --project with an unknown name is refused', async () => {
  const c = await started();
  const ran = await c.run('work', '--once', '--project', 'nope');
  expect(ran.code).toBe(1);
  expect(ran.err).toContain('no project named nope');
});
