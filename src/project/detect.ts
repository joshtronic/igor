import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Forge } from '../forge/index.ts';
import { forgeOf, hostOf } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

export type Origin = {
  forge: Forge | undefined;
  host: string;
};

export const packageManagers = [
  'npm',
  'bun',
  'pnpm',
  'yarn',
] as const;

export type PackageManager = (typeof packageManagers)[number];

export type GateChoice = {
  cmd: string[];
  script: string;
};

export type GateChoices = Record<'lint' | 'tests' | 'types', GateChoice[]>;

export const lockfiles: Record<string, PackageManager> = {
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'package-lock.json': 'npm',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
};

const typeScripts = [
  'typecheck',
  'types',
  'tsc',
  'check',
];

export function originOf(repo: string): Origin | undefined {
  const url = gitOutput(repo, [
    'remote',
    'get-url',
    'origin',
  ])?.trim();
  return url
    ? {
        forge: forgeOf(url),
        host: hostOf(url) ?? url,
      }
    : undefined;
}

function packageJsonOf(repo: string): Record<string, unknown> {
  const path = join(repo, 'package.json');
  if (!existsSync(path)) {
    return {};
  }
  const json = parseJson(readFileSync(path, 'utf8'), path);
  return isRecord(json) ? json : {};
}

function isPackageManager(value: string): value is PackageManager {
  return packageManagers.some((name) => name === value);
}

export function packageManagerOf(repo: string): PackageManager | undefined {
  const field = packageJsonOf(repo).packageManager;
  const named = typeof field === 'string' ? field.split('@')[0] : undefined;
  if (named !== undefined && isPackageManager(named)) {
    return named;
  }
  const found = new Set(
    Object.entries(lockfiles)
      .filter(([file]) => existsSync(join(repo, file)))
      .map(([, name]) => name),
  );
  return found.size === 1
    ? [
        ...found,
      ][0]
    : undefined;
}

export function scriptsOf(repo: string): string[] {
  const { scripts } = packageJsonOf(repo);
  return isRecord(scripts) ? Object.keys(scripts) : [];
}

function choice(manager: PackageManager, script: string): GateChoice {
  return {
    script,
    cmd:
      manager === 'npm' && script === 'test'
        ? [
            manager,
            script,
          ]
        : [
            manager,
            'run',
            script,
          ],
  };
}

function prefixed(scripts: string[], prefix: string): string[] {
  const fits = scripts.filter((name) => name.startsWith(prefix));
  return [
    ...fits.filter((name) => name === prefix),
    ...fits.filter((name) => name !== prefix),
  ];
}

export function gateChoices(
  scripts: string[],
  manager: PackageManager,
): GateChoices {
  function choices(names: string[]): GateChoice[] {
    return names.map((name) => choice(manager, name));
  }
  return {
    lint: choices(prefixed(scripts, 'lint')),
    tests: choices(prefixed(scripts, 'test')),
    types: choices(typeScripts.filter((name) => scripts.includes(name))),
  };
}
