import { expect, test } from 'bun:test';
import { readMode, readModels, writeGithubApp } from '../machine/index.ts';
import { setup } from './setup.ts';
import { setupModels } from './setup-models.ts';
import type { Asking } from './setup-world.ts';
import { asking, piWith } from './setup-world.ts';

const known = [
  'local/m1',
  'openrouter/acme/big',
];

test('each role takes a model pi knows; enter keeps the one set', async () => {
  const world = asking([
    'nope/x',
    'local/m1',
    '',
    '',
    '',
  ]);
  await setupModels(world.ctx, world.ask, piWith(known));
  expect(world.asked).toEqual([
    'build model [pi default]: ',
    'build model [pi default]: ',
    'review model [pi default]: ',
    'session model [pi default]: ',
    'advise model [pi default]: ',
  ]);
  expect(world.said).toEqual([
    'Pi providers: local signed in, openrouter signed in',
    '  build: coding model; balance capability and spend',
    '  review: independent model or provider from the build',
    '  session: strong reasoning model for discussion',
    '  advise: OpenRouter model; Igor checks its data routing',
    "pi doesn't know nope/x; pi --list-models lists the ones it does",
  ]);
  expect(readModels(world.configDir)).toEqual({
    build: 'local/m1',
  });
});

test('setup reports provider sign-in before asking for models', async () => {
  const world = asking([
    '',
    '',
    '',
    '',
  ]);
  await setupModels(
    world.ctx,
    world.ask,
    piWith(known, [
      'openrouter/acme/big',
    ]),
  );
  expect(world.said[0]).toBe(
    'Pi providers: local signed in, openrouter needs login',
  );
  expect(world.asked[0]).toBe('build model [pi default]: ');
});

test('setup stops until pi has a model and is signed in', async () => {
  const none = asking([]);
  await expect(setup(none.ctx, piWith(undefined))).rejects.toThrow(
    'run pi and /login',
  );
  const out = asking([
    'local/m1',
    '',
    '',
    '',
  ]);
  await expect(
    setup(
      out.ctx,
      piWith(known, [
        'local/m1',
      ]),
    ),
  ).rejects.toThrow(
    'pi auth login local --no-browser, then run igor setup again',
  );
  await expect(setup(asking([]).ctx, piWith(known))).rejects.toThrow(
    'setup stopped',
  );
});

test('an OpenRouter model needs its routing and a capped key', async () => {
  const world = asking([
    'openrouter/acme/big',
    '',
    '',
    '',
  ]);
  await expect(setup(world.ctx, piWith(known))).rejects.toThrow(
    'OpenRouter key has a spending limit, not spent: no key',
  );
});

test('setup keeps a GitHub App already set, if asked to', async () => {
  const world = asking([
    '',
    '',
    '',
    '',
    '',
  ]);
  writeGithubApp(world.configDir, {
    id: '7',
    key: '/k.pem',
  });
  expect(await setup(world.ctx, piWith(known))).toBe(0);
  expect(world.asked.at(-1)).toBe('Keep GitHub App 7? [Y/n] ');
  expect(world.said.at(-1)).toBe('set up; igor doctor checks the rest');
});

function onPlatform(platform: string): Asking {
  const world = asking([
    '',
    '',
    '',
    '',
    '',
  ]);
  writeGithubApp(world.configDir, {
    id: '7',
    key: '/k.pem',
  });
  world.ctx.args = [
    '--server',
  ];
  world.ctx.env.platform = platform;
  return world;
}

test('the installer makes a Linux machine a server through setup', async () => {
  const linux = onPlatform('linux');
  expect(await setup(linux.ctx, piWith(known))).toBe(0);
  expect(readMode(linux.configDir)).toBe('server');
  const mac = onPlatform('darwin');
  await expect(setup(mac.ctx, piWith(known))).rejects.toThrow(
    'a Mac runs Igor in personal mode',
  );
  expect(readMode(mac.configDir)).toBe('personal');
});
