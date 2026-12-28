import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PiApi, PiSettings, PiTool } from './pi-extension.ts';
import igorExtension, { settingsEnv } from './pi-extension.ts';

export type Handler = (event: Record<string, unknown>) => Promise<unknown>;

export type Loaded = {
  handlers: Map<string, Handler>;
  tools: PiTool[];
};

export const schema = {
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

export function folder(): string {
  return mkdtempSync(join(tmpdir(), 'igor-pi-ext-'));
}

export function hookScript(dir: string, body: string): string {
  const path = join(dir, 'hook.sh');
  writeFileSync(path, `#!/bin/sh\ncat > "${dir}/$1.json"\n${body}\n`, {
    mode: 0o755,
  });
  return path;
}

export async function load(settings: Partial<PiSettings>): Promise<Loaded> {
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

export async function fire(
  loaded: Loaded,
  event: string,
  payload: Record<string, unknown> = {},
): Promise<unknown> {
  return await loaded.handlers.get(event)?.(payload);
}
