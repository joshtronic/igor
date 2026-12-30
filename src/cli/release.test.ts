import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeMode } from '../machine/index.ts';
import { isDraining, startDrain } from './drain.ts';
import type { ReleaseDeps } from './release.ts';
import { releaseOf, releaseWatch } from './release.ts';
import type { Ran } from './upgrade.ts';
import { serverCtx } from './world.ts';

type Box = {
  deps: ReleaseDeps;
  out: string[];
  ran: string[];
  tick: (minutes: number) => void;
};

function box(isServer: boolean, installs = true): Box {
  const dir = mkdtempSync(join(tmpdir(), 'igor-release-'));
  const wrapper = join(dir, 'igor');
  writeFileSync(wrapper, 'exec bun /x/releases/v0.4.0/main.ts\n');
  const out: string[] = [];
  const ran: string[] = [];
  let now = 0;
  function run(argv: string[]): Ran {
    ran.push(argv[0] ?? '');
    if (argv[0] === 'sh' && installs) {
      writeFileSync(wrapper, 'exec bun /x/releases/v0.5.0/main.ts\n');
    }
    return {
      code: 0,
      out: argv[0] === 'gh' ? 'v0.5.0\n' : '',
    };
  }
  return {
    out,
    ran,
    deps: {
      isServer,
      run,
      wrapper,
      clock: () => now,
      current: 'v0.4.0',
      out: (line) => out.push(line),
      stateDir: dir,
    },
    tick: (minutes): void => {
      now += minutes * 60_000;
    },
  };
}

test('a personal machine hears of a release once, checked each 10m', () => {
  const { deps, out, ran, tick } = box(false);
  const released = releaseWatch(deps);
  expect(released(1)).toBe(false);
  tick(5);
  released(1);
  tick(5);
  released(1);
  expect(ran).toEqual([
    'gh',
    'gh',
  ]);
  expect(out).toEqual([
    'Igor v0.5.0 is out: brew upgrade igor, or run the installer again',
  ]);
  expect(isDraining(deps.stateDir)).toBe(false);
});

test('a server drains, upgrades once idle, and stops to restart', () => {
  const { deps, out } = box(true);
  const released = releaseWatch(deps);
  expect(released(2)).toBe(false);
  expect(isDraining(deps.stateDir)).toBe(true);
  expect(released(1)).toBe(false);
  expect(released(0)).toBe(true);
  expect(out).toEqual([
    'Igor v0.5.0 is out: the workers stop between steps to take it',
    'Igor upgraded from v0.4.0 to v0.5.0',
  ]);
});

test('a server that fails to upgrade works on, and skips that release', () => {
  const { deps, out, tick } = box(true, false);
  const released = releaseWatch(deps);
  released(0);
  expect(released(0)).toBe(false);
  expect(isDraining(deps.stateDir)).toBe(false);
  tick(10);
  expect(released(0)).toBe(false);
  expect(isDraining(deps.stateDir)).toBe(false);
  expect(out[1]).toBe('v0.5.0 did not install; back on v0.4.0');
  expect(out).toHaveLength(2);
});

test('a starting supervisor ends a drain left behind', () => {
  const out: string[] = [];
  const ctx = serverCtx(true, out);
  writeMode(ctx.env.configDir, 'personal');
  const gh = join(ctx.env.cwd, 'gh');
  writeFileSync(gh, '#!/bin/sh\necho v999.0.0\n');
  chmodSync(gh, 0o755);
  startDrain(ctx.env.stateDir);
  const released = releaseOf(
    {
      ...ctx,
      env: {
        ...ctx.env,
        ghBin: gh,
      },
    },
    (line) => out.push(line),
  );
  expect(isDraining(ctx.env.stateDir)).toBe(false);
  expect(released(0)).toBe(false);
  expect(out).toEqual([
    'Igor v999.0.0 is out: brew upgrade igor, or run the installer again',
  ]);
});
