import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { readGithubApp, writeGithubApp } from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';

function checkKey(file: string): void {
  if (!existsSync(file)) {
    refuse(`no key file at ${file}`);
  }
  if ((statSync(file).mode & 0o077) !== 0) {
    refuse(`others can read ${file}; chmod 600 it`);
  }
  try {
    createPrivateKey(readFileSync(file));
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    refuse(`${file} isn't a private key: ${why}`);
  }
}

export function githubApp(ctx: Ctx): number {
  const [id, key, ...rest] = ctx.args;
  if (id === undefined) {
    const app = readGithubApp(ctx.env.configDir);
    ctx.io.out(
      app
        ? `GitHub App ${app.id}, key ${app.key}`
        : 'no GitHub App; gh and git use their own sign-in',
    );
    return 0;
  }
  if (key === undefined || rest.length > 0 || !/^\d+$/.test(id)) {
    return usage(ctx, 'github-app [<App ID> <private key file>]');
  }
  const file = resolve(ctx.env.cwd, key);
  checkKey(file);
  writeGithubApp(ctx.env.configDir, {
    id,
    key: file,
  });
  ctx.io.out(`GitHub App ${id} set; igor doctor checks that it signs in`);
  return 0;
}
