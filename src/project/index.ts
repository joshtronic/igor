import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { gitOutput } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Project, Store } from '../store/index.ts';

export type Command = {
  cmd: string[];
  name: string;
};

export type ProjectConfig = {
  allowHosts: string[];
  checks: Command[];
  defaultBranch: string;
  gates: Command[];
  ship: 'merge' | 'pr';
  workflow: 'change';
};

function fail(message: string): never {
  throw new IgorError('project', message);
}

function strings(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
    ? v
    : undefined;
}

function command(v: unknown): Command | undefined {
  if (!isRecord(v) || typeof v.name !== 'string') {
    return undefined;
  }
  const cmd = strings(v.cmd);
  return cmd && cmd.length > 0
    ? {
        cmd,
        name: v.name,
      }
    : undefined;
}

function commands(v: unknown): Command[] | undefined {
  const list = Array.isArray(v) ? v.map(command) : undefined;
  return list?.every((c) => c !== undefined) ? list : undefined;
}

const ships = [
  'merge',
  'pr',
] as const;

function ship(v: unknown): 'merge' | 'pr' | undefined {
  return ships.find((s) => s === v);
}

function branch(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function configPath(repo: string): string {
  return join(repo, '.igor', 'config.json');
}

function parsed(path: string): Record<string, unknown> {
  if (!existsSync(path)) {
    fail(`${path}: not found; run igor init`);
  }
  try {
    const json = parseJson(readFileSync(path, 'utf8'), path);
    return isRecord(json) ? json : {};
  } catch (e) {
    return fail(`${path}: ${e instanceof Error ? e.message : 'unreadable'}`);
  }
}

export function readConfig(repo: string): ProjectConfig {
  const path = configPath(repo);
  const data = parsed(path);
  function need<T>(value: T | undefined, field: string): T {
    return value === undefined ? fail(`${path}: bad ${field}`) : value;
  }
  return {
    allowHosts: need(strings(data.allowHosts), 'allowHosts'),
    checks: need(commands(data.checks), 'checks'),
    defaultBranch: need(branch(data.defaultBranch), 'defaultBranch'),
    gates: need(commands(data.gates), 'gates'),
    ship: need(ship(data.ship), 'ship'),
    workflow: need(
      data.workflow === 'change' ? 'change' : undefined,
      'workflow',
    ),
  };
}

function defaultBranchOf(repo: string): string {
  const origin = gitOutput(repo, [
    'symbolic-ref',
    '--short',
    'refs/remotes/origin/HEAD',
  ])?.trim();
  if (origin) {
    return origin.replace(/^origin\//, '');
  }
  return (
    gitOutput(repo, [
      'symbolic-ref',
      '--short',
      'HEAD',
    ])?.trim() ?? 'main'
  );
}

function writeConfig(repo: string, gates: Command[]): void {
  if (existsSync(configPath(repo))) {
    if (gates.length > 0) {
      fail('.igor/config.json already exists; change its gates there');
    }
    return;
  }
  const config: ProjectConfig = {
    gates,
    allowHosts: [],
    checks: [],
    defaultBranch: defaultBranchOf(repo),
    ship: 'merge',
    workflow: 'change',
  };
  mkdirSync(join(repo, '.igor'), {
    recursive: true,
  });
  writeFileSync(configPath(repo), `${JSON.stringify(config, null, 2)}\n`);
}

export function initProject(s: Store, path: string, gates: Command[]): Project {
  const repo = gitOutput(path, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  if (!repo) {
    fail(`not a git repository: ${path}`);
  }
  writeConfig(repo, gates);
  const known = s.projects().find((p) => p.path === repo);
  return (
    known
    ?? s.addProject({
      name: repo.split('/').at(-1) ?? repo,
      path: repo,
    })
  );
}
