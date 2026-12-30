import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { forgetBot } from './github-bot.ts';

export type GithubApp = {
  id: string;
  key: string;
  api?: string;
  curl?: string;
};

type Token = {
  expires: number;
  token: string;
};

const refreshMs = 10 * 60 * 1_000;

const state: {
  owners: Map<string, string>;
  tokens: Map<string, Token>;
  app?: GithubApp;
} = {
  owners: new Map(),
  tokens: new Map(),
};

export function useGithubApp(app: GithubApp | undefined): void {
  state.app = app;
  state.tokens.clear();
  forgetBot();
}

export function withoutGitVars(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
}

function part(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function jwtOf(id: string, pem: string, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1_000);
  const head = part({
    alg: 'RS256',
    typ: 'JWT',
  });
  const claims = part({
    exp: seconds + 540,
    iat: seconds - 60,
    iss: id,
  });
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${claims}`);
  return `${head}.${claims}.${signer.sign(pem, 'base64url')}`;
}

export function fail(message: string): never {
  throw new IgorError('forge', `GitHub App sign-in: ${message}`);
}

export function call(app: GithubApp, auth: string, path: string): unknown {
  const ran = Bun.spawnSync(
    [
      app.curl ?? 'curl',
      '-sS',
      ...(path.endsWith('/access_tokens')
        ? [
            '-X',
            'POST',
          ]
        : []),
      '-H',
      '@-',
      '-w',
      '\n%{http_code}',
      `${app.api ?? 'https://api.github.com'}${path}`,
    ],
    {
      env: withoutGitVars(),
      stderr: 'pipe',
      stdin: Buffer.from(
        `Authorization: Bearer ${auth}\nAccept: application/vnd.github+json\n`,
      ),
      stdout: 'pipe',
    },
  );
  const out = ran.stdout.toString();
  const code = out.slice(out.lastIndexOf('\n') + 1);
  const body = out.slice(0, out.lastIndexOf('\n'));
  if (ran.exitCode !== 0 || !code.startsWith('2')) {
    const why = /"message":\s*"([^"]*)"/.exec(body)?.[1] ?? body;
    fail(`${path} answered ${code}: ${why}${ran.stderr.toString()}`.trim());
  }
  return parseJson(body, path);
}

function installationOf(app: GithubApp, jwt: string, owner: string): number {
  const list = call(app, jwt, '/app/installations?per_page=100');
  const found = (Array.isArray(list) ? list : [])
    .filter(isRecord)
    .find(
      (i) =>
        isRecord(i.account) && String(i.account.login).toLowerCase() === owner,
    );
  return found ? Number(found.id) : fail(`the App isn't installed on ${owner}`);
}

export function tokenOf(app: GithubApp, owner: string, now: Date): string {
  const held = state.tokens.get(owner);
  if (held && held.expires - now.getTime() > refreshMs) {
    return held.token;
  }
  const jwt = jwtOf(app.id, readFileSync(app.key, 'utf8'), now);
  const id = installationOf(app, jwt, owner);
  const made = call(app, jwt, `/app/installations/${id}/access_tokens`);
  if (!isRecord(made) || typeof made.token !== 'string') {
    return fail('GitHub sent no token');
  }
  state.tokens.set(owner, {
    expires: Date.parse(String(made.expires_at)),
    token: made.token,
  });
  return made.token;
}

export function ownerAt(dir: string): string {
  const known = state.owners.get(dir);
  if (known !== undefined) {
    return known;
  }
  const url = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      'remote',
      'get-url',
      'origin',
    ],
    {
      env: withoutGitVars(),
      stderr: 'ignore',
    },
  ).stdout.toString();
  const owner = /github\.com[:/]([^/]+)\//.exec(url)?.[1]?.toLowerCase() ?? '';
  state.owners.set(dir, owner);
  return owner;
}

function tokenVars(token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GH_TOKEN: token,
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_KEY_1: 'url.https://github.com/.insteadOf',
    GIT_CONFIG_KEY_2: 'url.https://github.com/.insteadOf',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    GIT_CONFIG_VALUE_1: 'git@github.com:',
    GIT_CONFIG_VALUE_2: 'ssh://git@github.com/',
  };
}

export function appEnv(
  dir: string,
  vars: (app: GithubApp, owner: string) => Record<string, string>,
): Record<string, string | undefined> {
  const env = withoutGitVars();
  const { app } = state;
  const owner = app ? ownerAt(dir) : '';
  if (!app || owner === '') {
    return env;
  }
  return {
    ...env,
    ...vars(app, owner),
  };
}

export function forgeEnv(
  dir: string,
  now = new Date(),
): Record<string, string | undefined> {
  return appEnv(dir, (app, owner) => tokenVars(tokenOf(app, owner, now)));
}

export function ownerEnv(
  owner: string,
  now = new Date(),
): Record<string, string | undefined> {
  const { app } = state;
  return app
    ? {
        ...withoutGitVars(),
        ...tokenVars(tokenOf(app, owner.toLowerCase(), now)),
      }
    : withoutGitVars();
}

export type Signed =
  | {
      env: Record<string, string | undefined>;
    }
  | {
      error: string;
    };

export function signedEnv(dir: string, make = forgeEnv): Signed {
  try {
    return {
      env: make(dir),
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function appProblem(
  app: GithubApp,
  now = new Date(),
): string | undefined {
  try {
    call(app, jwtOf(app.id, readFileSync(app.key, 'utf8'), now), '/app');
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
