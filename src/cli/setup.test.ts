import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readGithubApp } from '../machine/index.ts';
import { fakeCurl } from '../testing/index.ts';
import { setup } from './setup.ts';
import type { Asking } from './setup-world.ts';
import { asking, piWith } from './setup-world.ts';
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

type Run = Asking & {
  ran: Promise<number>;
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
  const world = asking(
    [
      '',
      '',
      '',
      '',
      ...answers,
    ],
    curlFor(app, installs),
  );
  return {
    ...world,
    ran: setup(world.ctx, piWith([])),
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
  expect(setup.asked.slice(4, 7)).toEqual([
    'GitHub App ID, gh for account, enter for new App: ',
    'GitHub App ID, gh for account, enter for new App: ',
    '(hidden)',
  ]);
  expect(setup.said.at(-2)).toBe(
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

test('with no App yet, setup links to one with its access set', async () => {
  const setup = run(`\n123\n${pasted}`, app);
  expect(await setup.ran).toBe(0);
  const link = setup.said.find((line) => line.startsWith('Make the App at '));
  const url = new URL(link?.split(' ')[4]?.replace(/,$/, '') ?? '');
  expect(url.origin + url.pathname).toBe(
    'https://github.com/settings/apps/new',
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    ...full,
    checks: 'read',
    public: 'false',
    url: 'https://github.com/joshtronic/igor',
    webhook_active: 'false',
  });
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
  await expect(setup.ran).rejects.toThrow(
    'the App needs contents: write (has read), statuses: read; change it at '
      + 'https://github.com/organizations/acme/settings/apps/igor-test/'
      + 'permissions, then run igor setup again',
  );
  await setup.ran.catch(() => undefined);
  expect(readGithubApp(setup.configDir)).toBeUndefined();
});

test('an App installed nowhere says where to install it', async () => {
  const setup = run(`123\n${pasted}`, app, []);
  await expect(setup.ran).rejects.toThrow(
    "the App isn't installed anywhere; install it from "
      + 'https://github.com/settings/apps/igor-test, then run igor setup again',
  );
  await setup.ran.catch(() => undefined);
});

test('a paste that is not a key, or no answer, stops setup', async () => {
  await expect(
    run('123\nnope\n-----END RSA PRIVATE KEY-----', app).ran,
  ).rejects.toThrow("that isn't a private key");
  await expect(run('', app).ran).rejects.toThrow('setup stopped');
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

test('fresh setup checks the gh login without creating an App', async () => {
  const world = asking([
    '',
    '',
    '',
    '',
    'gh',
  ]);
  const probe = piWith([]);
  const run = probe.run;
  probe.run = (args): ReturnType<typeof run> => {
    if (args[0] !== 'gh') {
      return run(args);
    }
    expect(args).toEqual([
      'gh',
      'api',
      'user',
      '--jq',
      '.login',
    ]);
    return {
      code: 0,
      out: 'worker\n',
    };
  };
  expect(await setup(world.ctx, probe)).toBe(0);
  expect(world.said.at(-2)).toBe(
    'Using gh as worker. Git uses its own signing config.',
  );
  expect(readGithubApp(world.configDir)).toBeUndefined();
});

test('account setup stops without a login', async () => {
  const world = asking([
    '',
    '',
    '',
    '',
    'gh',
  ]);
  await expect(setup(world.ctx, piWith([]))).rejects.toThrow('gh auth login');
});
