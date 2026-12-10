import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { forgeNames, forgeOf, hostOf, isForge } from '../forge/index.ts';
import { commitMsgHook, gitOutput } from '../git/index.ts';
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
  forge: Forge;
  gates: Command[];
  merge: string;
  workflow: 'change';
  bodyCheck?: string[];
  evidence?: string[];
};

const defaultMerge = 'chore: merge {base}';

export function mergeMessage(
  cfg: ProjectConfig,
  base = cfg.defaultBranch,
): string {
  return cfg.merge.replaceAll('{base}', base);
}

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

function nonEmpty(v: unknown): string | undefined {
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

function commandOf(path: string, v: unknown, field: string): string[] {
  const cmd = strings(v);
  return cmd && cmd.length > 0 ? cmd : fail(`${path}: bad ${field}`);
}

function evidenceOf(
  path: string,
  data: Record<string, unknown>,
): Pick<ProjectConfig, 'bodyCheck' | 'evidence'> {
  const evidence =
    data.evidence === undefined
      ? undefined
      : commandOf(path, data.evidence, 'evidence');
  const bodyCheck =
    data.bodyCheck === undefined
      ? undefined
      : commandOf(path, data.bodyCheck, 'bodyCheck');
  if (evidence && bodyCheck) {
    return {
      bodyCheck,
      evidence,
    };
  }
  if (!(evidence || bodyCheck)) {
    return {};
  }
  return fail(
    evidence
      ? `${path}: bad bodyCheck: it comes with evidence`
      : `${path}: bad evidence: it comes with bodyCheck`,
  );
}

export function readConfig(repo: string): ProjectConfig {
  const path = configPath(repo);
  const data = parsed(path);
  function need<T>(value: T | undefined, field: string): T {
    return value === undefined ? fail(`${path}: bad ${field}`) : value;
  }
  const pair = evidenceOf(path, data);
  return {
    ...pair,
    allowHosts: need(strings(data.allowHosts), 'allowHosts'),
    checks: need(commands(data.checks), 'checks'),
    defaultBranch: need(nonEmpty(data.defaultBranch), 'defaultBranch'),
    forge: need(isForge(data.forge) ? data.forge : undefined, 'forge'),
    gates: need(commands(data.gates), 'gates'),
    merge:
      data.merge === undefined
        ? defaultMerge
        : need(nonEmpty(data.merge), 'merge'),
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

function forgeFor(repo: string, named: Forge | undefined): Forge {
  const url = gitOutput(repo, [
    'remote',
    'get-url',
    'origin',
  ])?.trim();
  if (!url) {
    fail('no origin remote; Igor works on repos that have one');
  }
  const forge = named ?? forgeOf(url);
  if (forge === undefined) {
    fail(
      `can't tell which forge ${hostOf(url) ?? url} is; `
        + 'run igor init --forge github, gitlab or forgejo',
    );
  }
  if (forge !== 'github') {
    fail(`${forgeNames[forge]} isn't supported yet`);
  }
  return forge;
}

function writeConfig(repo: string, gates: Command[], forge: Forge): void {
  if (existsSync(configPath(repo))) {
    if (gates.length > 0) {
      fail('.igor/config.json already exists; change its gates there');
    }
    return;
  }
  const config: Omit<ProjectConfig, 'merge'> = {
    forge,
    gates,
    allowHosts: [],
    checks: [],
    defaultBranch: defaultBranchOf(repo),
    workflow: 'change',
  };
  mkdirSync(join(repo, '.igor'), {
    recursive: true,
  });
  writeFileSync(configPath(repo), `${JSON.stringify(config, null, 2)}\n`);
}

function checkMerge(repo: string): void {
  const message = mergeMessage(readConfig(repo));
  const heard = commitMsgHook(repo, message);
  if (!heard.ok) {
    fail(
      `the commit-msg hook refuses the merge message "${message}":\n`
        + `${heard.out}\n`
        + 'set "merge" in .igor/config.json to a message it accepts; '
        + '{base} stands for the default branch',
    );
  }
}

export function initProject(
  s: Store,
  path: string,
  gates: Command[],
  forge?: Forge,
): Project {
  const repo = gitOutput(path, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  if (!repo) {
    fail(`not a git repository: ${path}`);
  }
  writeConfig(repo, gates, forgeFor(repo, forge));
  checkMerge(repo);
  const known = s.projects().find((p) => p.path === repo);
  return (
    known
    ?? s.addProject({
      name: repo.split('/').at(-1) ?? repo,
      path: repo,
    })
  );
}
