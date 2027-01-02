import { createPrivateKey } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkApp, newAppLink } from '../git/index.ts';
import { readGithubApp, writeGithubApp, writeMode } from '../machine/index.ts';
import type { Ask, Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';
import { realProbe } from './doctor.ts';
import type { ModelProbe } from './setup-models.ts';
import { setupModels } from './setup-models.ts';

async function answer(
  ask: Ask,
  question: string,
  secret = false,
): Promise<string> {
  return (await ask(question, secret)) ?? refuse('setup stopped');
}

async function appId(ctx: Ctx, ask: Ask): Promise<string> {
  const fresh = !readGithubApp(ctx.env.configDir);
  const prompt = fresh
    ? 'GitHub App ID, gh for account, enter for new App: '
    : 'GitHub App ID (enter to make one): ';
  while (true) {
    const id = (await answer(ask, prompt)).trim();
    if (fresh && id === 'gh') {
      return id;
    }
    if (/^\d+$/.test(id)) {
      return id;
    }
    if (id === '') {
      ctx.io.out(
        `Make the App at ${newAppLink()}, generate its private key, `
          + 'and install it on your repos.',
      );
    }
  }
}

async function pastedKey(ctx: Ctx, ask: Ask): Promise<string> {
  ctx.io.out("Paste the App's private key; it ends at its END line.");
  const lines: string[] = [];
  while (true) {
    const line = await answer(ask, '', true);
    lines.push(line.trim());
    if (/^-----END [A-Z ]*PRIVATE KEY-----$/.test(line.trim())) {
      break;
    }
  }
  const pem = `${lines.join('\n').trim()}\n`;
  try {
    createPrivateKey(pem);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    refuse(`that isn't a private key: ${why}`);
  }
  return pem;
}

function savedKey(configDir: string, pem: string): string {
  const file = join(configDir, 'github-app.pem');
  mkdirSync(configDir, {
    recursive: true,
  });
  writeFileSync(file, pem, {
    mode: 0o600,
  });
  chmodSync(file, 0o600);
  return file;
}

function account(ctx: Ctx, probe: ModelProbe): void {
  const login = probe.run([
    'gh',
    'api',
    'user',
    '--jq',
    '.login',
  ]);
  if (login.code !== 0 || !login.out.trim()) {
    refuse('run gh auth login as the worker, then run igor setup again');
  }
  ctx.io.out(
    `Using gh as ${login.out.trim()}. Git uses its own signing config.`,
  );
}

async function setupApp(ctx: Ctx, ask: Ask, id: string): Promise<void> {
  const key = savedKey(ctx.env.configDir, await pastedKey(ctx, ask));
  const check = checkApp({
    id,
    key,
    curl: ctx.env.curlBin,
  });
  if (check.missing.length > 0) {
    refuse(
      `the App needs ${check.missing.join(', ')}; change it at `
        + `${check.settings}/permissions, then run igor setup again`,
    );
  }
  if (check.installs.length === 0) {
    refuse(
      `the App isn't installed anywhere; install it from ${check.settings}, `
        + 'then run igor setup again',
    );
  }
  writeGithubApp(ctx.env.configDir, {
    id,
    key,
  });
  ctx.io.out(
    `GitHub App ${check.slug} signs in, installed on `
      + `${check.installs.join(', ')}; Igor commits as ${check.slug}[bot]`,
  );
}

export async function setup(
  ctx: Ctx,
  probe: ModelProbe = realProbe,
): Promise<number> {
  const [flag, ...rest] = ctx.args;
  if (rest.length > 0 || (flag !== undefined && flag !== '--server')) {
    return usage(ctx, 'setup');
  }
  if (flag && (ctx.env.platform ?? process.platform) === 'darwin') {
    refuse(
      'server mode runs Igor under systemd, which macOS does not have; '
        + 'a Mac runs Igor in personal mode',
    );
  }
  const ask =
    ctx.io.ask ?? refuse('igor setup asks questions; run it in a terminal');
  await setupModels(ctx, ask, probe);
  const app = readGithubApp(ctx.env.configDir);
  const keep = app && (await answer(ask, `Keep GitHub App ${app.id}? [Y/n] `));
  if (!(app && /^y?$/i.test((keep ?? '').trim()))) {
    const id = await appId(ctx, ask);
    if (id === 'gh') {
      account(ctx, probe);
    } else {
      await setupApp(ctx, ask, id);
    }
  }
  if (flag) {
    writeMode(ctx.env.configDir, 'server');
  }
  ctx.io.out('set up; igor doctor checks the rest');
  return 0;
}
