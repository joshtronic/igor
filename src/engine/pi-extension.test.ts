import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fire, folder, hookScript, load, schema } from './pi-bench.ts';
import { settingsEnv } from './pi-extension.ts';

afterEach(() => {
  delete process.env[settingsEnv];
});

test('submit_result takes the step schema and ends the run', async () => {
  const [tool] = (await load({})).tools;
  expect(tool?.name).toBe('submit_result');
  expect(tool?.parameters).toEqual(schema);
  const done = await tool?.execute('call_1', {
    summary: 'built it',
  });
  expect(done).toMatchObject({
    details: {
      summary: 'built it',
    },
    terminate: true,
  });
});

test('an edit the hook refuses is blocked with its reason', async () => {
  const dir = folder();
  const loaded = await load({
    cut: hookScript(dir, 'echo "cut it first" >&2; exit 2'),
  });
  const blocked = await fire(loaded, 'tool_call', {
    input: {
      path: 'a.ts',
    },
    toolName: 'edit',
  });
  expect(blocked).toEqual({
    block: true,
    reason: 'cut it first',
  });
  expect(readFileSync(join(dir, 'edit.json'), 'utf8')).toContain('"cwd"');
});

test('an edit the hook allows goes through', async () => {
  const loaded = await load({
    cut: hookScript(folder(), 'exit 0'),
  });
  const passed = await fire(loaded, 'tool_call', {
    input: {},
    toolName: 'write',
  });
  expect(passed).toBeUndefined();
});

test('a bash call hands its command to the hook', async () => {
  const dir = folder();
  const loaded = await load({
    cut: hookScript(dir, 'exit 0'),
  });
  await fire(loaded, 'tool_call', {
    input: {
      command: 'igor cut "a" "b"',
    },
    toolName: 'bash',
  });
  const sent = readFileSync(join(dir, 'bash.json'), 'utf8');
  expect(sent).toContain('igor cut \\"a\\" \\"b\\"');
});

test('the hook warning is added to an edit result', async () => {
  const warning = JSON.stringify({
    decision: 'block',
    reason: 'finish, then cut',
  });
  const loaded = await load({
    cut: hookScript(folder(), `echo '${warning}'`),
  });
  const changed = await fire(loaded, 'tool_result', {
    content: [
      {
        text: 'edited',
        type: 'text',
      },
    ],
    toolName: 'edit',
  });
  expect(changed).toEqual({
    content: [
      {
        text: 'edited',
        type: 'text',
      },
      {
        text: 'finish, then cut',
        type: 'text',
      },
    ],
  });
});

test('a quiet hook leaves the edit result alone', async () => {
  const loaded = await load({
    cut: hookScript(folder(), 'exit 0'),
  });
  const changed = await fire(loaded, 'tool_result', {
    content: [],
    toolName: 'edit',
  });
  expect(changed).toBeUndefined();
});

test('without a cut command tools are not checked', async () => {
  const loaded = await load({});
  expect(
    await fire(loaded, 'tool_call', {
      input: {},
      toolName: 'edit',
    }),
  ).toBeUndefined();
  expect(
    await fire(loaded, 'tool_result', {
      toolName: 'edit',
    }),
  ).toBeUndefined();
});

test('past the turn limit every tool call stops the run', async () => {
  const loaded = await load({
    maxTurns: 1,
  });
  await fire(loaded, 'turn_start');
  await fire(loaded, 'turn_start');
  const stopped = await fire(loaded, 'tool_call', {
    input: {},
    toolName: 'read',
  });
  expect(stopped).toMatchObject({
    block: true,
    terminate: true,
  });
});

test('a fenced run hooks the plain command, then fences it', async () => {
  const dir = folder();
  const loaded = await load({
    cut: hookScript(dir, 'exit 0'),
    fence: {
      allowHosts: [
        'registry.npmjs.org',
      ],
    },
  });
  const input = {
    command: 'ls',
  };
  await fire(loaded, 'tool_call', {
    input,
    toolName: 'bash',
  });
  expect(readFileSync(join(dir, 'bash.json'), 'utf8')).toContain('"ls"');
  expect(input.command).toMatch(/sandbox-exec|bwrap/);
  expect(input.command).toContain('ls');
});

test('a fenced run keeps the hook refusal over the fence', async () => {
  const loaded = await load({
    cut: hookScript(folder(), 'echo "no" >&2; exit 2'),
    fence: {
      allowHosts: [],
    },
  });
  const input = {
    command: 'ls',
  };
  const blocked = await fire(loaded, 'tool_call', {
    input,
    toolName: 'bash',
  });
  expect(blocked).toEqual({
    block: true,
    reason: 'no',
  });
  expect(input.command).toBe('ls');
});

test('a run that stops unsubmitted is asked once to submit', async () => {
  const loaded = await load({});
  const asked = await fire(loaded, 'agent_before_settle', {
    entries: [],
  });
  expect(asked).toMatchObject({
    continue: true,
    entries: [
      {
        content: expect.stringContaining('without calling submit_result'),
        type: 'custom_message',
      },
    ],
  });
  expect(await fire(loaded, 'agent_before_settle')).toBeUndefined();
});

test('a run that submitted, or ran out of turns, is not asked', async () => {
  const submitted = await load({});
  await fire(submitted, 'tool_call', {
    input: {},
    toolName: 'submit_result',
  });
  expect(await fire(submitted, 'agent_before_settle')).toBeUndefined();
  const spent = await load({
    maxTurns: 1,
  });
  await fire(spent, 'turn_start');
  await fire(spent, 'turn_start');
  expect(await fire(spent, 'agent_before_settle')).toBeUndefined();
});
