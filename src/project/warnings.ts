import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDirOf } from '../machine/index.ts';
import type { Gates } from './agents.ts';
import {
  agentsLimit,
  gateRoles,
  hasGatesSection,
  parseGates,
} from './agents.ts';
import { isNoTests, storedGates } from './config-gates.ts';
import { homeOf } from './home.ts';

function agentsGates(path: string): Gates | string {
  try {
    return parseGates(readFileSync(path, 'utf8'), path);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function drift(stored: Gates, shared: Gates): string[] {
  return gateRoles.flatMap((role) =>
    stored[role] === shared[role]
      ? []
      : [
          `${role} is ${stored[role] ?? 'unset'} in the config, `
            + `${shared[role] ?? 'unset'} in AGENTS.md`,
        ],
  );
}

function gateWarnings(
  repo: string,
  configFile: string,
  agentsDir: string,
): string[] {
  const stored = storedGates(configFile);
  if (!hasGatesSection(agentsDir)) {
    return [];
  }
  if (stored === undefined) {
    return [
      `the gates come from AGENTS.md; igor init ${repo} keeps them `
        + `in ${configFile}`,
    ];
  }
  const shared = agentsGates(join(agentsDir, 'AGENTS.md'));
  if (typeof shared === 'string') {
    return [
      `AGENTS.md's gates do not read: ${shared}`,
    ];
  }
  const differ = drift(stored, shared);
  return differ.length === 0
    ? []
    : [
        `AGENTS.md's gates differ from ${configFile}, which Igor runs: `
          + differ.join('; '),
      ];
}

function testsWarnings(configFile: string): string[] {
  const stored = storedGates(configFile);
  return stored === undefined
    || stored.tests !== undefined
    || isNoTests(configFile)
    ? []
    : [
        `${configFile} has no tests gate, so nothing shows a change works; `
          + 'add one, or set "noTests": true to run without',
      ];
}

export function projectWarnings(
  repo: string,
  configDir = configDirOf(),
): string[] {
  const { agentsDir, configFile } = homeOf(repo, configDir);
  const agents = join(agentsDir, 'AGENTS.md');
  const lines = existsSync(agents)
    ? readFileSync(agents, 'utf8').trimEnd().split('\n').length
    : 0;
  return [
    ...gateWarnings(repo, configFile, agentsDir),
    ...testsWarnings(configFile),
    ...(lines > agentsLimit
      ? [
          `AGENTS.md is ${lines} lines, over ${agentsLimit}; `
            + 'every agent reads all of it on every run',
        ]
      : []),
  ];
}
