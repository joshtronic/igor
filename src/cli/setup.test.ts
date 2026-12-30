import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readGithubApp } from '../machine/index.ts';
import { openStore } from '../store/index.ts';
import { fakeCurl } from '../testing/index.ts';
import type { Ctx } from './ctx.ts';
import { setup } from './setup.ts';
import { createCli } from './world.ts';

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2_048,
  privateKeyEncoding: {
    format: 'pem',
    type: 'pkcs1',
  },
  publicKeyEncoding: {
    format: 'pem',
    type: 'spki',
  },
});

const full = {
  actions: 'read',
  checks: 'write',
  contents: 'write',
  metadata: 'read',
  pull_requests: 'write',
  statuses: 'read',
};

type Run = {
  asked: string[];
  configDir: string;
  ran: Promise<number>;
  said: string[];
};

function curlFor(app: object, installs: string[]): string {
  const [curl, dir] = fakeCurl();
  writeFileSync(join(dir, 'public.pem'), keys.publicKey);
  writeFileSync(join(dir, 'app.json'), JSON.stringify(app));
  writeFileSync(
    join(dir, 'installations.json'),
    JSON.stringify(
      installs.map((login) => ({
        account: {
          login,
        },
      })),
    ),
  );
  return curl;
}

function run(
  typed: string,
  app: object,
  installs = [
    'Acme',
  ],
): Run {
  const answers = typed === '' ? [] : typed.split('\n');
  const root = mkdtempSync(join(tmpdir(), 'igor-setup-'));
  const asked: string[] = [];
  const said: string[] = [];
  const configDir = join(root, 'config');
  const ctx: Ctx = {
    args: [],
    env: {
      configDir,
      curlBin: curlFor(app, installs),
      cwd: root,
      stateDir: join(root, 'state'),
    },
    io: {
      ask: (question, secret = false) => {
        asked.push(secret ? '(hidden)' : question);
        return Promise.resolve(answers.shift());
      },
      err: (line) => said.push(line),
      out: (line) => said.push(line),
      sleep: () => Promise.resolve(),
      stdin: () => Promise.resolve(''),
    },
    store: openStore(join(root, 'state')),
  };
  return {
    asked,
    configDir,
    said,
    ran: setup(ctx),
  };
}

const pasted = keys.privateKey.trim();

const app = {
  owner: {
    login: 'someone',
    type: 'User',
  },
  permissions: full,
  slug: 'igor-test',
};

test('setup takes an App ID and a pasted key, then checks it', async () => {
  const setup = run(`abc\n123\n${pasted}`, app);
  expect(await setup.ran).toBe(0);
  expect(setup.asked.slice(0, 3)).toEqual([
    'GitHub App ID: ',
    'GitHub App ID: ',
    '(hidden)',
  ]);
  expect(setup.said.at(-1)).toBe(
    'GitHub App igor-test signs in, installed on Acme; '
      + 'Igor commits as igor-test[bot]',
  );
  const key = join(setup.configDir, 'github-app.pem');
  expect(readGithubApp(setup.configDir)).toEqual({
    key,
    id: '123',
  });
  expect(readFileSync(key, 'utf8')).toBe(`${keys.privateKey.trim()}\n`);
  expect(statSync(key).mode & 0o777).toBe(0o600);
});

test('an App short of access says what to change, and where', async () => {
  const setup = run(`123\n${pasted}`, {
    ...app,
    owner: {
      login: 'acme',
      type: 'Organization',
    },
    permissions: {
      ...full,
      contents: 'read',
      statuses: undefined,
    },
  });
  expect(setup.ran).rejects.toThrow(
    'the App needs contents: write (has read), statuses: read; change it at '
      + 'https://github.com/organizations/acme/settings/apps/igor-test/'
      + 'permissions, then run igor setup again',
  );
  await setup.ran.catch(() => undefined);
  expect(readGithubApp(setup.configDir)).toBeUndefined();
});

test('an App installed nowhere says where to install it', async () => {
  const setup = run(`123\n${pasted}`, app, []);
  expect(setup.ran).rejects.toThrow(
    "the App isn't installed anywhere; install it from "
      + 'https://github.com/settings/apps/igor-test, then run igor setup again',
  );
  await setup.ran.catch(() => undefined);
});

test('a paste that is not a key, or no answer, stops setup', async () => {
  expect(
    run('123\nnope\n-----END RSA PRIVATE KEY-----', app).ran,
  ).rejects.toThrow("that isn't a private key");
  expect(run('', app).ran).rejects.toThrow('setup stopped');
});

test('setup takes no options and needs a terminal', async () => {
  const cli = createCli();
  expect((await cli.run('setup', 'now')).code).toBe(2);
  expect((await cli.run('setup')).err).toContain('run it in a terminal');
});

test('setup is the one way to add a GitHub App', async () => {
  const cli = createCli();
  const ran = await cli.run('github-app', '123', 'app.pem');
  expect(ran.code).toBe(2);
  expect(ran.err).toContain('| setup |');
});
