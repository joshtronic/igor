import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ownerEnv } from './github-app.ts';

export type Named = {
  name: string;
  owner: string;
};

const patterns = [
  /^(\w[\w-]*)\/([\w.-]+?)(?:\.git)?$/,
  /^https:\/\/github\.com\/(\w[\w-]*)\/([\w.-]+?)(?:\.git)?\/?$/,
  /^git@github\.com:(\w[\w-]*)\/([\w.-]+?)(?:\.git)?$/,
];

export function namedRepo(text: string): Named | undefined {
  for (const pattern of patterns) {
    const [, owner, name] = pattern.exec(text) ?? [];
    if (owner && name && !/^\.+$/.test(name)) {
      return {
        name,
        owner,
      };
    }
  }
  return undefined;
}

export function originKey(url: string): string {
  const named = namedRepo(url.trim());
  return named
    ? `${named.owner}/${named.name}`.toLowerCase()
    : url.trim().replace(/\.git$/, '');
}

export function cloneRepo(
  repo: Named,
  dest: string,
  base = 'https://github.com',
): string | undefined {
  let env: Record<string, string | undefined>;
  try {
    env = ownerEnv(repo.owner);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  mkdirSync(dirname(dest), {
    recursive: true,
  });
  const ran = Bun.spawnSync(
    [
      'git',
      'clone',
      '-q',
      `${base}/${repo.owner}/${repo.name}.git`,
      dest,
    ],
    {
      env,
      stderr: 'pipe',
    },
  );
  return ran.exitCode === 0 ? undefined : ran.stderr.toString().trim();
}
