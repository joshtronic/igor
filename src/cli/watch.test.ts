import { expect, test } from 'bun:test';
import { openStore } from '../store/index.ts';
import { specced, started, work } from './world.ts';

test('watching an item with no run says there is nothing to show', async () => {
  const cli = await started();
  expect(await cli.run('watch', '1')).toEqual({
    code: 0,
    err: '',
    out: '#1 has no run log yet',
  });
  expect((await cli.run('watch')).err).toBe('usage: igor watch <id>');
});

test('watching a finished run prints its log and closes', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('approve', '1');
  await work(cli, 1);
  const ran = await cli.run('watch', '1');
  expect(ran.out.split('\n')).toEqual([
    '#1 Add a dark mode · 1-build.jsonl',
    '→ StructuredOutput',
    '■ success',
  ]);
});

test('watching a run that has started waits on its own log', async () => {
  const cli = await started();
  specced(cli);
  await cli.run('approve', '1');
  const store = openStore(cli.stateDir);
  store.append({
    data: {
      step: 'build',
    },
    itemId: 1,
    type: 'run.started',
  });
  store.close();
  const ran = await cli.run('watch', '1');
  expect(ran.out.split('\n')).toEqual([
    '#1 Add a dark mode · 1-build.jsonl',
    '■ the run ended without writing its log',
  ]);
});
