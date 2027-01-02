import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extensionPath } from '../engine/index.ts';
import { parseJson } from '../json/index.ts';
import { writeModel } from '../machine/index.ts';
import { changeWorkflow } from '../workflow/index.ts';
import type { Setup } from './bench.ts';
import { createSetup } from './bench.ts';
import { openSession } from './index.ts';
import { piSessionSettings, planBrief, sessionModel } from './pi-session.ts';

function openPi(setup: Setup): Promise<string> {
  return openSession(
    {
      piBin: setup.bin,
      stateDir: setup.stateDir,
      store: setup.store,
      workflow: changeWorkflow,
    },
    setup.itemId,
  );
}

function plansOf(setup: Setup): string {
  return join(setup.stateDir, 'plans', String(setup.itemId));
}

function worktreeOf(setup: Setup): string {
  return realpathSync(join(setup.stateDir, 'worktrees', String(setup.itemId)));
}

test('a pi machine brainstorms in pi with igor extension', async () => {
  const setup = createSetup('cp "$IGOR_PI_SETTINGS" seen.json');
  await openPi(setup);
  const [call = []] = setup.calls();
  const [cwd, ...args] = call;
  expect(cwd).toBe(worktreeOf(setup));
  expect(args[0]).toBe('--session-id');
  expect(args[1]).toMatch(/^[0-9a-f-]{36}$/);
  expect(args.slice(2, 8)).toEqual([
    '-n',
    `${setup.store.projects()[0]?.name} · #${setup.itemId} Reminders`,
    '-e',
    extensionPath,
    '--append-system-prompt',
    planBrief(plansOf(setup)),
  ]);
  expect(args[8]).toContain('Reminders');
  const seen = readFileSync(join(cwd ?? '', 'seen.json'), 'utf8');
  expect(parseJson(seen, 'seen')).toEqual(piSessionSettings(plansOf(setup)));
});

test('a second pi session opens the same pi session again', async () => {
  const setup = createSetup('true');
  await openPi(setup);
  await openPi(setup);
  const [first = [], second = []] = setup.calls();
  expect(second[1]).toBe('--session-id');
  expect(second[2]).toBe(first[2]);
  expect(second).not.toContain(first.at(-1));
});

test('the plan pi writes is settled when the session ends', async () => {
  const setup = createSetup('printf "# Plan\\n" > "$IGOR_PLANS/reminders.md"');
  expect(await openPi(setup)).toBe(
    `#${setup.itemId} spec settled from 1 file; now at approve`,
  );
});

test('a pi session past shaping may write the whole worktree', async () => {
  const setup = createSetup(
    [
      'printf "# Plan\\n" > "$IGOR_PLANS/reminders.md"',
      'cp "$IGOR_PI_SETTINGS" seen.json',
    ].join('\n'),
  );
  await openPi(setup);
  await openPi(setup);
  const [, second = []] = setup.calls();
  expect(second).not.toContain('--append-system-prompt');
  const seen = readFileSync(join(worktreeOf(setup), 'seen.json'), 'utf8');
  expect(parseJson(seen, 'seen')).toEqual(
    piSessionSettings(join(setup.stateDir, 'worktrees', String(setup.itemId))),
  );
});

test("a session runs on the machine's session model, if it names one", () => {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-models-'));
  expect(sessionModel(configDir)).toEqual([]);
  writeModel(configDir, 'session', 'github-copilot/gpt-5');
  expect(sessionModel(configDir)).toEqual([
    '--model',
    'github-copilot/gpt-5',
  ]);
  expect(sessionModel(undefined)).toEqual([]);
});

test('a session on openrouter needs the routing first', () => {
  const configDir = mkdtempSync(join(tmpdir(), 'igor-models-'));
  const agentDir = mkdtempSync(join(tmpdir(), 'igor-pi-agent-'));
  const was = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  writeModel(configDir, 'session', 'openrouter/deepseek/deepseek-v4');
  expect(() => sessionModel(configDir)).toThrow(
    "pi's models.json must send openrouter to https://us.openrouter.ai/api/v1",
  );
  if (was === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = was;
  }
});

test('temporary Pi settings disappear even on a nonzero exit', async () => {
  const setup = createSetup('echo "$IGOR_PI_SETTINGS" > settings-path; exit 7');
  await openPi(setup);
  const path = join(worktreeOf(setup), 'settings-path');
  expect(existsSync(readFileSync(path, 'utf8').trim())).toBe(false);
});
