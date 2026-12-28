import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { forgeNames, isForge } from '../forge/index.ts';
import { commitMsgHook, gitOutput } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { configDirOf } from '../machine/index.ts';
import type { Project, Store } from '../store/index.ts';
import type { Command, Gates } from './agents.ts';
import { gatesConfig, placeGates } from './agents.ts';
import type { Origin } from './detect.ts';
import { originOf } from './detect.ts';
import type { Where } from './home.ts';
import { homeOf, newHomeOf, whereOf } from './home.ts';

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
  fast?: string;
  rulesFile?: string;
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

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((x) => typeof x === 'string')
    ? value
    : undefined;
}

function command(value: unknown): Command | undefined {
  if (!isRecord(value) || typeof value.name !== 'string') {
    return undefined;
  }
  const cmd = strings(value.cmd);
  return cmd && cmd.length > 0
    ? {
        cmd,
        name: value.name,
      }
    : undefined;
}

function commands(value: unknown): Command[] | undefined {
  const list = Array.isArray(value) ? value.map(command) : undefined;
  return list?.every((c) => c !== undefined) ? list : undefined;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function parsed(path: string): Record<string, unknown> {
  if (!existsSync(path)) {
    fail(`${path}: not found; run igor init`);
  }
  try {
    const json = parseJson(readFileSync(path, 'utf8'), path);
    return isRecord(json) ? json : {};
  } catch (error) {
    return fail(
      `${path}: ${error instanceof Error ? error.message : 'unreadable'}`,
    );
  }
}

function commandOf(path: string, value: unknown, field: string): string[] {
  const cmd = strings(value);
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

export function readConfig(
  repo: string,
  configDir = configDirOf(),
): ProjectConfig {
  const home = homeOf(repo, configDir);
  const path = home.configFile;
  const data = parsed(path);
  function need<T>(value: T | undefined, field: string): T {
    return value === undefined ? fail(`${path}: bad ${field}`) : value;
  }
  if (data.gates !== undefined) {
    fail(
      `${path}: gates moved to AGENTS.md's ## Gates section; `
        + 'remove "gates" from it',
    );
  }
  const pair = evidenceOf(path, data);
  const config = {
    ...pair,
    allowHosts: need(strings(data.allowHosts), 'allowHosts'),
    checks: need(commands(data.checks), 'checks'),
    defaultBranch: need(nonEmpty(data.defaultBranch), 'defaultBranch'),
    forge: need(isForge(data.forge) ? data.forge : undefined, 'forge'),
    merge:
      data.merge === undefined
        ? defaultMerge
        : need(nonEmpty(data.merge), 'merge'),
    workflow: need<'change'>(
      data.workflow === 'change' ? 'change' : undefined,
      'workflow',
    ),
  };
  return {
    ...config,
    ...gatesConfig(home.agentsDir),
    ...(home.agentsDir === repo
      ? {}
      : {
          rulesFile: join(home.agentsDir, 'AGENTS.md'),
        }),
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

export function requireOrigin(repo: string): Origin {
  return (
    originOf(repo)
    ?? fail('no origin remote; Igor works on repos that have one')
  );
}

export function checkForge(forge: Forge): Forge {
  return forge === 'github'
    ? forge
    : fail(`${forgeNames[forge]} isn't supported yet`);
}

function forgeFor(repo: string, named: Forge | undefined): Forge {
  const origin = requireOrigin(repo);
  const forge = named ?? origin.forge;
  if (forge === undefined) {
    fail(
      `can't tell which forge ${origin.host} is; `
        + 'run igor init --forge github, gitlab or forgejo',
    );
  }
  return checkForge(forge);
}

function writeConfig(file: string, repo: string, forge: Forge): void {
  if (existsSync(file)) {
    return;
  }
  const isLocal = !file.startsWith(join(repo, '.igor'));
  const config: Omit<ProjectConfig, 'gates' | 'merge'> & {
    repo?: string;
  } = {
    forge,
    allowHosts: [],
    checks: [],
    defaultBranch: defaultBranchOf(repo),
    workflow: 'change',
    ...(isLocal
      ? {
          repo,
        }
      : {}),
  };
  mkdirSync(dirname(file), {
    recursive: true,
  });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

function checkMerge(repo: string, configDir: string): void {
  const message = mergeMessage(readConfig(repo, configDir));
  const heard = commitMsgHook(repo, message);
  if (!heard.ok) {
    fail(
      `the commit-msg hook refuses the merge message "${message}":\n`
        + `${heard.out}\n`
        + `set "merge" in ${homeOf(repo, configDir).configFile} `
        + 'to a message it accepts; '
        + '{base} stands for the default branch',
    );
  }
}

export function initProject(
  store: Store,
  path: string,
  gates: Gates,
  forge?: Forge,
  wanted?: Partial<Where>,
): Project {
  const repo = gitOutput(path, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  if (!repo) {
    fail(`not a git repository: ${path}`);
  }
  const where = whereOf(wanted);
  const known = homeOf(repo, where.configDir);
  const home = existsSync(known.configFile) ? known : newHomeOf(repo, where);
  const place = placeGates(home.agentsDir, gates);
  writeConfig(home.configFile, repo, forgeFor(repo, forge));
  place();
  checkMerge(repo, where.configDir);
  const project = store.projects().find((p) => p.path === repo);
  return (
    project
    ?? store.addProject({
      name: repo.split('/').at(-1) ?? repo,
      path: repo,
    })
  );
}

export type { Command, GateRole, Gates } from './agents.ts';
export {
  gateRoles,
  hasGatesSection,
  isGateRole,
  parseGates,
} from './agents.ts';
export type { Origin } from './detect.ts';
export type { Where } from './home.ts';
export { homeOf } from './home.ts';
export { localRules } from './local-rules.ts';
export type { Verified } from './verify.ts';
export { verifiedLines, verifyGates } from './verify.ts';
