import { afterEach, expect, test } from 'bun:test';
import { fire, folder, load } from './pi-bench.ts';
import { settingsEnv } from './pi-extension.ts';

afterEach(() => {
  delete process.env[settingsEnv];
});

test('a session has no result tool and no turn limit', async () => {
  const loaded = await load({
    fence: {
      allowHosts: [],
      writable: folder(),
    },
    isSession: true,
    maxTurns: 0,
  });
  expect(loaded.tools).toEqual([]);
  await fire(loaded, 'turn_start');
  expect(
    await fire(loaded, 'tool_call', {
      input: {},
      toolName: 'read',
    }),
  ).toBeUndefined();
  expect(
    await fire(loaded, 'tool_call', {
      input: {
        path: 'src/x.ts',
      },
      toolName: 'write',
    }),
  ).toMatchObject({
    block: true,
  });
});

test('the extension passes the other worktrees to the fence', async () => {
  const other = folder();
  const loaded = await load({
    fence: {
      allowHosts: [],
      also: [
        other,
      ],
      writable: folder(),
    },
    isSession: true,
    maxTurns: 0,
  });
  expect(
    await fire(loaded, 'tool_call', {
      input: {
        path: `${other}/api.ts`,
      },
      toolName: 'write',
    }),
  ).toBeUndefined();
});
