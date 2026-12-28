import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readGithubApp } from '../machine/index.ts';
import { createCli } from './world.ts';

function keyIn(dir: string, text: string, mode = 0o600): string {
  const file = join(dir, 'app.pem');
  writeFileSync(file, text);
  chmodSync(file, mode);
  return file;
}

const pem = generateKeyPairSync('rsa', {
  modulusLength: 2_048,
  privateKeyEncoding: {
    format: 'pem',
    type: 'pkcs1',
  },
  publicKeyEncoding: {
    format: 'pem',
    type: 'spki',
  },
}).privateKey;

test('the App and its key are saved for the machine', async () => {
  const cli = createCli();
  expect((await cli.run('github-app')).out).toBe(
    'no GitHub App; gh and git use their own sign-in',
  );
  const key = keyIn(cli.repo, pem);
  expect((await cli.run('github-app', '123', key)).out).toBe(
    'GitHub App 123 set; igor doctor checks that it signs in',
  );
  expect(readGithubApp(cli.configDir)).toEqual({
    key,
    id: '123',
  });
  expect((await cli.run('github-app')).out).toBe(`GitHub App 123, key ${key}`);
});

test('a key others can read, or that is not a key, is refused', async () => {
  const cli = createCli();
  const missing = join(cli.repo, 'nope.pem');
  for (const [key, err] of [
    [
      missing,
      `igor: no key file at ${missing}`,
    ],
    [
      keyIn(cli.repo, pem, 0o644),
      `igor: others can read ${join(cli.repo, 'app.pem')}; chmod 600 it`,
    ],
  ] as const) {
    expect((await cli.run('github-app', '123', key)).err).toBe(err);
  }
  const junk = keyIn(cli.repo, 'not a key\n');
  const ran = await cli.run('github-app', '123', junk);
  expect(ran.err).toStartWith(`igor: ${junk} isn't a private key:`);
  expect(readGithubApp(cli.configDir)).toBeUndefined();
});

test('the App ID must be a number and the key must be given', async () => {
  const cli = createCli();
  for (const args of [
    [
      'my-app',
      'app.pem',
    ],
    [
      '123',
    ],
  ]) {
    expect((await cli.run('github-app', ...args)).err).toBe(
      'usage: igor github-app [<App ID> <private key file>]',
    );
  }
});
