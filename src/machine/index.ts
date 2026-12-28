import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { GithubApp } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { dirsOf } from './dirs.ts';
import type { Models, Role } from './models.ts';
import { checkModels } from './models.ts';

export type Permissions = 'auto' | 'dangerous';

const modes: Permissions[] = [
  'auto',
  'dangerous',
];

function checkChoice<T extends string>(
  name: string,
  choices: T[],
  value: unknown,
): T {
  const found = choices.find((c) => c === value);
  if (found !== undefined) {
    return found;
  }
  throw new IgorError(
    'machine',
    `${name} must be ${choices.join(' or ')}, not ${String(value)}`,
  );
}

export function checkPermissions(value: unknown): Permissions {
  return checkChoice('permissions', modes, value);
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

export type Rules = 'repo' | 'local';

const homes: Rules[] = [
  'repo',
  'local',
];

export function isRules(value: string): value is Rules {
  return homes.some((h) => h === value);
}

export function checkRules(value: unknown): Rules {
  return checkChoice('rules', homes, value);
}

export type Engines = 'claude' | 'pi';

const engines: Engines[] = [
  'claude',
  'pi',
];

export function checkEngine(value: unknown): Engines {
  return checkChoice('engine', engines, value);
}

function readSetting(configDir: string, key: string): unknown {
  return readMachine(join(configDir, 'config.json'))[key];
}

function writeSetting(configDir: string, key: string, value: unknown): void {
  const file = join(configDir, 'config.json');
  const data = {
    ...readMachine(file),
    [key]: value,
  };
  mkdirSync(configDir, {
    recursive: true,
  });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function machineSetting<T extends string>(
  key: string,
  check: (value: unknown) => T,
  fallback: T,
): {
  read: (configDir: string) => T;
  write: (configDir: string, value: T) => void;
} {
  return {
    read: (configDir): T => {
      const value = readSetting(configDir, key);
      return value === undefined ? fallback : check(value);
    },
    write: (configDir, value): void => writeSetting(configDir, key, value),
  };
}

export const { read: readPermissions, write: writePermissions } =
  machineSetting('permissions', checkPermissions, 'auto');

export const { read: readRules, write: writeRules } = machineSetting(
  'rules',
  checkRules,
  'repo',
);

export const { read: readEngine, write: writeEngine } = machineSetting(
  'engine',
  checkEngine,
  'claude',
);

export function readGithubApp(configDir: string): GithubApp | undefined {
  const app = readSetting(configDir, 'githubApp');
  if (app === undefined) {
    return undefined;
  }
  if (!isRecord(app) || typeof app.id !== 'string' || !app.key) {
    throw new IgorError(
      'machine',
      'githubApp must be {"id": "<App ID>", "key": "<private key file>"}',
    );
  }
  return {
    id: app.id,
    key: String(app.key),
  };
}

export function writeGithubApp(configDir: string, app: GithubApp): void {
  writeSetting(configDir, 'githubApp', {
    id: app.id,
    key: app.key,
  });
}

export function readModels(configDir: string): Models {
  return checkModels(readSetting(configDir, 'models'));
}

export function writeModel(
  configDir: string,
  role: Role,
  model: string | undefined,
): void {
  const models = readModels(configDir);
  writeSetting(
    configDir,
    'models',
    Object.fromEntries(
      Object.entries({
        ...models,
        [role]: model,
      }).filter(([, m]) => m !== undefined),
    ),
  );
}

export function configDirOf(): string {
  return dirsOf(process.env, homedir()).config;
}

export type { Dirs } from './dirs.ts';
export { dirsOf } from './dirs.ts';
export type { Models, Role } from './models.ts';
export { isRole, roles } from './models.ts';
export { igorVersion } from './version.ts';
