import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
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

function machineDirOf(repo: string, configDir: string): string {
  return join(configDir, 'projects', basename(repo));
}

function homeFor(repo: string, configDir: string, rules: Rules): Home {
  const machine = machineDirOf(repo, configDir);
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
  const isLocal = existsSync(
    join(machineDirOf(repo, configDir), 'config.json'),
  );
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
