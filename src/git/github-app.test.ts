import { afterEach, expect, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidenceBody, findOpenPr } from '../forge/index.ts';
import { parseJson } from '../json/index.ts';
import { appKeys, fakeAppCurl, git, scratchRepo } from '../testing/index.ts';
import {
  appProblem,
  forgeEnv,
  jwtOf,
  ownerEnv,
  useGithubApp,
} from './github-app.ts';
import { commitWork } from './index.ts';
import { run } from './run.ts';

const keys = appKeys;

const now = new Date('2026-12-28T12:00:00Z');

afterEach(() => {
  useGithubApp(undefined);
});

function decoded(part: string): unknown {
  return parseJson(Buffer.from(part, 'base64url').toString(), 'jwt');
}

function signedIn(installed = 'Acme'): string {
  const [curl, dir, key] = fakeAppCurl();
  writeFileSync(join(dir, 'expires'), '2026-12-28T13:00:00Z');
  writeFileSync(join(dir, 'slug'), 'igor-test');
  writeFileSync(
    join(dir, 'installations.json'),
    JSON.stringify([
      {
        account: {
          login: installed,
        },
        id: 7,
      },
    ]),
  );
  useGithubApp({
    curl,
    key,
    api: 'https://api.example.test',
    id: '123',
  });
  return dir;
}

function githubRepo(url = 'https://github.com/Acme/widgets.git'): string {
  const repo = scratchRepo();
  git(repo, 'remote', 'add', 'origin', url);
  return repo;
}

function calls(dir: string): string[] {
  return readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
}

test('the JWT names the App and lasts nine minutes', () => {
  const [head = '', claims = '', signature = ''] = jwtOf(
    '123',
    keys.privateKey,
    now,
  ).split('.');
  const seconds = now.getTime() / 1_000;
  expect(decoded(head)).toEqual({
    alg: 'RS256',
    typ: 'JWT',
  });
  expect(decoded(claims)).toEqual({
    exp: seconds + 540,
    iat: seconds - 60,
    iss: '123',
  });
  const isValid = verify(
    'RSA-SHA256',
    Buffer.from(`${head}.${claims}`),
    keys.publicKey,
    Buffer.from(signature, 'base64url'),
  );
  expect(isValid).toBe(true);
});

test('gh and git get the token for the repo owner', () => {
  const dir = signedIn();
  const env = forgeEnv(githubRepo(), now);
  expect(env.GH_TOKEN).toBe('token-7-1');
  const basic = Buffer.from('x-access-token:token-7-1').toString('base64');
  expect(env.GIT_CONFIG_VALUE_0).toBe(`AUTHORIZATION: basic ${basic}`);
  expect(env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraheader');
  expect(calls(dir)).toEqual([
    'GET https://api.example.test/app/installations?per_page=100',
    'POST https://api.example.test/app/installations/7/access_tokens',
  ]);
});

test('a clone gets the token for the owner it names', () => {
  signedIn();
  expect(ownerEnv('Acme', now).GH_TOKEN).toBe('token-7-1');
});

test('a token is kept until ten minutes before it expires', () => {
  const dir = signedIn();
  const repo = githubRepo('git@github.com:acme/widgets.git');
  forgeEnv(repo, now);
  expect(forgeEnv(repo, new Date('2026-12-28T12:49:00Z')).GH_TOKEN).toBe(
    'token-7-1',
  );
  expect(calls(dir)).toHaveLength(2);
  expect(forgeEnv(repo, new Date('2026-12-28T12:51:00Z')).GH_TOKEN).toBe(
    'token-7-2',
  );
});

test('no App, or a repo off GitHub, gets no token', () => {
  expect(forgeEnv(githubRepo(), now).GH_TOKEN).toBe(process.env.GH_TOKEN);
  signedIn();
  const offGithub = githubRepo('https://example.com/acme/widgets.git');
  expect(forgeEnv(offGithub, now).GIT_CONFIG_COUNT).toBeUndefined();
});

test('an App not installed on the owner says so', () => {
  signedIn('someone-else');
  expect(() => forgeEnv(githubRepo())).toThrow(
    "GitHub App sign-in: the App isn't installed on acme",
  );
});

test('an answer with no token is refused', () => {
  writeFileSync(join(signedIn(), 'no-token'), '');
  expect(() => forgeEnv(githubRepo())).toThrow('GitHub sent no token');
});

function refuseKey(dir: string): void {
  writeFileSync(
    join(dir, 'public.pem'),
    generateKeyPairSync('rsa', {
      modulusLength: 2_048,
      publicKeyEncoding: {
        format: 'pem',
        type: 'spki',
      },
    }).publicKey,
  );
}

test('a key GitHub refuses stops the push and gh', () => {
  refuseKey(signedIn());
  const repo = githubRepo();
  const pushed = run(repo, [
    'push',
    'origin',
    'main',
  ]);
  expect(pushed.ok).toBe(false);
  expect(pushed.out).toContain('answered 401');
  const found = findOpenPr('gh', repo, 'topic');
  expect(found.ok ? '' : found.out).toContain('answered 401');
  expect(
    run(repo, [
      'status',
    ]).ok,
  ).toBe(true);
});

test('evidence commands stop when the App cannot sign in', () => {
  refuseKey(signedIn());
  const repo = githubRepo();
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const done = evidenceBody(
    {
      bodyCheck: [
        'true',
      ],
      evidence: [
        'true',
      ],
    },
    {
      repo,
      base: 'main',
      ci: '',
      head: 'topic',
      intro: '',
      scratch: mkdtempSync(join(tmpdir(), 'igor-app-')),
      sha: 'abc1234',
      tooling: 'main',
    },
  );
  expect(done.ok).toBe(false);
  expect(done.ok ? '' : done.out).toContain('answered 401');
});

test("Igor's commits use the App bot's identity", () => {
  const dir = signedIn();
  const repo = githubRepo();
  git(repo, 'config', 'commit.gpgsign', 'false');
  for (const name of [
    'one.txt',
    'two.txt',
  ]) {
    writeFileSync(join(repo, name), 'new\n');
    expect(commitWork(repo, `feat: add ${name}`).ok).toBe(true);
  }
  expect(calls(dir).filter((c) => c.includes('/users/'))).toHaveLength(1);
  expect(git(repo, 'log', '-1', '--format=%an <%ae> %cn %G?')).toBe(
    'igor-test[bot] <99+igor-test[bot]@users.noreply.github.com> '
      + 'igor-test[bot] N',
  );
});

test("Igor's App commits honor the repo's signing config", () => {
  signedIn();
  const repo = githubRepo();
  git(repo, 'config', 'gpg.program', 'false');
  git(repo, 'config', 'commit.gpgsign', 'true');
  writeFileSync(join(repo, 'new.txt'), 'new\n');
  expect(commitWork(repo, 'feat: signed App commit').ok).toBe(false);
});

test('a bot GitHub cannot name stops the commit', () => {
  for (const [slug, why] of [
    [
      '',
      'GitHub sent no App name',
    ],
    [
      'other',
      'GitHub has no user other[bot]',
    ],
  ]) {
    writeFileSync(join(signedIn(), 'slug'), slug ?? '');
    const repo = githubRepo();
    writeFileSync(join(repo, 'new.txt'), 'new\n');
    expect(commitWork(repo, 'feat: add a file').out).toContain(why ?? '');
  }
});

test('the App check signs a JWT and asks GitHub for the App', () => {
  const dir = signedIn();
  const app = {
    api: 'https://api.example.test',
    curl: join(dir, 'curl'),
    id: '123',
    key: join(dir, 'app.pem'),
  };
  expect(appProblem(app)).toBeUndefined();
  refuseKey(dir);
  expect(appProblem(app)).toContain('/app answered 401');
});
