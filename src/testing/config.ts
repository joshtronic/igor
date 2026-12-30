import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDirOf } from '../machine/index.ts';
import { homeOf } from '../project/index.ts';

export function configFile(repo: string, configDir = configDirOf()): string {
  return homeOf(repo, configDir).configFile;
}

export function writeConfigFile(repo: string, text: string): void {
  mkdirSync(join(repo, '.igor'), {
    recursive: true,
  });
  writeFileSync(join(repo, '.igor', 'config.json'), text);
}

export function writeRepoConfig(repo: string): void {
  writeConfigFile(
    repo,
    JSON.stringify({
      allowHosts: [],
      checks: [],
      defaultBranch: 'main',
      forge: 'github',
      gates: {
        tests: 'true',
      },
      workflow: 'change',
    }),
  );
}

export function setMerge(repo: string, merge: string): void {
  const file = configFile(repo);
  const text = readFileSync(file, 'utf8');
  writeFileSync(
    file,
    text.replace(
      '"workflow":',
      `"merge": ${JSON.stringify(merge)},\n  "workflow":`,
    ),
  );
}
