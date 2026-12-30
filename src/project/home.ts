import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';
import { configDirOf } from '../machine/index.ts';

export type Where = {
  configDir: string;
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

function localHome(dir: string): Home {
  return {
    agentsDir: dir,
    configFile: join(dir, 'config.json'),
  };
}

function repoHomeOf(repo: string): Home {
  return {
    agentsDir: repo,
    configFile: join(repo, '.igor', 'config.json'),
  };
}

export function homeOf(repo: string, configDir: string): Home {
  const claimed = claimedDirOf(repo, configDir);
  if (claimed) {
    return localHome(claimed);
  }
  const inRepo = repoHomeOf(repo);
  return existsSync(inRepo.configFile)
    ? inRepo
    : localHome(freeDirOf(repo, configDir));
}

export function whereOf(where: Partial<Where> = {}): Where {
  return {
    configDir: where.configDir ?? configDirOf(),
  };
}

export function newHomeOf(repo: string, where: Where): Home {
  const dir = claimedDirOf(repo, where.configDir);
  return localHome(dir ?? freeDirOf(repo, where.configDir));
}
