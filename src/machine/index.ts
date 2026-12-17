import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

export type Permissions = 'auto' | 'dangerous';

const modes: Permissions[] = [
  'auto',
  'dangerous',
];

export function checkPermissions(value: unknown): Permissions {
  const mode = modes.find((m) => m === value);
  if (mode !== undefined) {
    return mode;
  }
  throw new IgorError(
    'machine',
    `permissions must be auto or dangerous, not ${String(value)}`,
  );
}

function readMachine(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  const data = parseJson(readFileSync(file, 'utf8'), file);
  if (!isRecord(data)) {
    throw new IgorError('machine', `${file} must hold a JSON object`);
  }
  return data;
}

export function readPermissions(configDir: string): Permissions {
  const data = readMachine(join(configDir, 'config.json'));
  return data.permissions === undefined
    ? 'auto'
    : checkPermissions(data.permissions);
}

export function writePermissions(
  configDir: string,
  permissions: Permissions,
): void {
  const file = join(configDir, 'config.json');
  const data = {
    ...readMachine(file),
    permissions,
  };
  mkdirSync(configDir, {
    recursive: true,
  });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export type { Dirs } from './dirs.ts';
export { dirsOf } from './dirs.ts';
