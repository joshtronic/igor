import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratchDir } from '../engine/index.ts';
import { writeModel } from '../machine/index.ts';

function launch(
  home: string,
  cwd: string,
  ...args: string[]
): Bun.SyncSubprocess {
  return Bun.spawnSync(
    [
      process.execPath,
      join(import.meta.dir, 'main.ts'),
      'chat',
      ...args,
    ],
    {
      cwd,
      env: {
        HOME: home,
        IGOR_PI_BIN: join(home, 'pi'),
        IGOR_PI_SETTINGS: 'stale',
        IGOR_PLANS: 'stale',
      },
    },
  );
}

test('chat runs in place without project or server setup', () => {
  using scratch = scratchDir();
  const home = scratch.path;
  const cwd = join(home, 'my project', 'nested');
  mkdirSync(cwd, {
    recursive: true,
  });
  writeModel(join(home, '.config/igor'), 'session', 'local/chat');
  writeFileSync(
    join(home, 'pi'),
    [
      '#!/bin/sh',
      'test -z "$IGOR_PI_SETTINGS$IGOR_PLANS" || exit 5',
      'pwd -P',
      'printf "%s\\n" "$@"',
      'exit 7',
    ].join('\n'),
    {
      mode: 0o755,
    },
  );
  const ran = launch(home, cwd);
  expect(ran.exitCode).toBe(7);
  const args = (ran.stdout?.toString() ?? '').trim().split('\n');
  expect(args[0]).toEndWith('/my project/nested');
  expect(args[args.indexOf('--model') + 1]).toBe('local/chat');
  expect(args).toContain('--no-tools');
  expect(args).toContain('--no-extensions');
  expect(args).toContain('--no-context-files');
  expect(args).toContain('--no-skills');
  expect(args).toContain('--no-mcp');
  expect(args.at(-1)).toEndWith('/skills/plan/SKILL.md');
  expect(readdirSync(cwd)).toEqual([]);
  expect(existsSync(join(home, '.local/state/igor'))).toBe(false);
});

test('chat rejects extra Pi flags and explains a missing binary', () => {
  using scratch = scratchDir();
  const home = scratch.path;
  expect(launch(home, home, '--tools').exitCode).toBe(2);
  const ran = launch(home, home);
  expect(ran.exitCode).toBe(1);
  expect(ran.stderr?.toString()).toContain('pi-coding-agent');
});
