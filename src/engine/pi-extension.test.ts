import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PiApi, PiSettings, PiTool } from './pi-extension.ts';
import igorExtension, { settingsEnv } from './pi-extension.ts';

type Handler = (event: Record<string, unknown>) => Promise<unknown>;

type Loaded = {
  handlers: Map<string, Handler>;
  tools: PiTool[];
};

const schema = {
  properties: {
    summary: {
      type: 'string',
    },
  },
  required: [
    'summary',
  ],
  type: 'object',
};

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'igor-pi-ext-'));
}

function hookScript(dir: string, body: string): string {
  const path = join(dir, 'hook.sh');
  writeFileSync(path, `#!/bin/sh\ncat > "${dir}/$1.json"\n${body}\n`, {
    mode: 0o755,
  });
  return path;
}

async function load(settings: Partial<PiSettings>): Promise<Loaded> {
  const dir = folder();
  const file = join(dir, 'settings.json');
  writeFileSync(
    file,
    JSON.stringify({
      schema,
      maxTurns: 5,
      ...settings,
    }),
  );
  process.env[settingsEnv] = file;
  const loaded: Loaded = {
    handlers: new Map(),
    tools: [],
  };
  const api: PiApi = {
    on: (event, handler) => {
      loaded.handlers.set(event, handler);
    },
    registerTool: (tool) => {
      loaded.tools.push(tool);
    },
  };
  await igorExtension(api);
  return loaded;
}

async function fire(
  loaded: Loaded,
  event: string,
  payload: Record<string, unknown> = {},
): Promise<unknown> {
  return await loaded.handlers.get(event)?.(payload);
}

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
