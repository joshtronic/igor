import { configDirOf } from '../machine/index.ts';
import { storedGates } from './config-gates.ts';
import { homeOf } from './home.ts';

export function projectWarnings(
  repo: string,
  configDir = configDirOf(),
): string[] {
  const { configFile } = homeOf(repo, configDir);
  const stored = storedGates(configFile);
  return stored === undefined || stored.tests !== undefined
    ? []
    : [
        `${configFile} has no tests gate, so nothing shows a change works; `
          + 'add one',
      ];
}
