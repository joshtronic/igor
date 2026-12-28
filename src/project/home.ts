import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';
import type { Rules } from '../machine/index.ts';
import { configDirOf, readRules } from '../machine/index.ts';

export type Where = {
  configDir: string;
  rules: Rules;
};

export type Home = {
  agentsDir: string;
  configFile: string;
};

function repoIn(dir: string): string | undefined {
  const file = join(dir, 'config.json');
  if (!existsSync(file)) {
    return undefined;
  }
  const data = parseJson(readFileSync(file, 'utf8'), file);
  return isRecord(data) && typeof data.repo === 'string' ? data.repo : '';
}

function claimedDirOf(repo: string, configDir: string): string | undefined {
  const projects = join(configDir, 'projects');
  const dirs = existsSync(projects) ? readdirSync(projects) : [];
  const claimed = dirs
    .map((name) => join(projects, name))
    .find((dir) => repoIn(dir) === repo);
  const legacy = join(projects, basename(repo));
  return claimed ?? (repoIn(legacy) === '' ? legacy : undefined);
}

function numbered(configDir: string, name: string, count: number): string {
  return join(configDir, 'projects', count === 1 ? name : `${name}-${count}`);
}

function freeDirOf(repo: string, configDir: string): string {
  let count = 1;
  while (repoIn(numbered(configDir, basename(repo), count)) !== undefined) {
    count += 1;
  }
  return numbered(configDir, basename(repo), count);
}

function homeFor(repo: string, configDir: string, rules: Rules): Home {
  const machine = claimedDirOf(repo, configDir) ?? freeDirOf(repo, configDir);
  return rules === 'local'
    ? {
        agentsDir: machine,
        configFile: join(machine, 'config.json'),
      }
    : {
        agentsDir: repo,
        configFile: join(repo, '.igor', 'config.json'),
      };
}

export function homeOf(repo: string, configDir: string): Home {
  const isLocal = claimedDirOf(repo, configDir) !== undefined;
  return homeFor(repo, configDir, isLocal ? 'local' : 'repo');
}

export function whereOf(where: Partial<Where> = {}): Where {
  const configDir = where.configDir ?? configDirOf();
  return {
    configDir,
    rules: where.rules ?? readRules(configDir),
  };
}

export function newHomeOf(repo: string, where: Where): Home {
  return homeFor(repo, where.configDir, where.rules);
}
