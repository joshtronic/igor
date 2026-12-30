#!/usr/bin/env bun
import { createVerify } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir = '', ...args] = Bun.argv.slice(2);

function read(name: string): string {
  const file = join(dir, name);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function answer(body: string, code: number): never {
  process.stdout.write(`${body}\n${code}`);
  process.exit(0);
}

function isSigned(headers: string): boolean {
  const jwt = /Authorization: Bearer (\S+)/.exec(headers)?.[1] ?? '';
  const [head = '', claims = '', signature = ''] = jwt.split('.');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${head}.${claims}`);
  return verifier.verify(read('public.pem'), signature, 'base64url');
}

const url = args.at(-1) ?? '';

const isPost = args.includes('POST');

appendFileSync(join(dir, 'calls'), `${isPost ? 'POST' : 'GET'} ${url}\n`);

const headers = await Bun.stdin.text();

if (url.includes('/users/')) {
  const name = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
  const isToken = headers.includes('Bearer token-');
  answer(
    isToken && name === 'igor-test[bot]' ? '{"id":99}' : '{}',
    isToken ? 200 : 401,
  );
}

if (url.includes('/installation/repositories')) {
  const id = /Bearer token-(\d+)-/.exec(headers)?.[1] ?? '';
  answer(read(`repositories-${id}.json`), id === '' ? 401 : 200);
}

if (url.endsWith('/api/v1/key')) {
  const isKey = headers.includes('Bearer sk-or-test');
  answer(isKey ? read('key.json') : '{"error":"no key"}', isKey ? 200 : 401);
}

if (!isSigned(headers)) {
  answer('{"message":"A JSON web token could not be decoded"}', 401);
}

if (url.endsWith('/app') && existsSync(join(dir, 'app.json'))) {
  answer(read('app.json'), 200);
}

if (url.endsWith('/app')) {
  const slug = read('slug').trim();
  answer(
    JSON.stringify(
      slug === ''
        ? {}
        : {
            slug,
          },
    ),
    200,
  );
}

if (isPost && existsSync(join(dir, 'no-token'))) {
  answer('{}', 201);
}

if (isPost) {
  const id = /installations\/(\d+)\//.exec(url)?.[1] ?? '';
  const count = read('calls')
    .split('\n')
    .filter((l) => l.startsWith('POST'));
  answer(
    JSON.stringify({
      expires_at: read('expires').trim(),
      token: `token-${id}-${count.length}`,
    }),
    201,
  );
}

answer(read('installations.json'), 200);
