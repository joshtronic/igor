import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ran } from './upgrade.ts';
import { installedWrapper, isNewer, upgrade } from './upgrade.ts';
import { spawned, upgradeCommand } from './upgrade-command.ts';
import { createCli, serverCtx } from './world.ts';

const old = 'exec bun /data/igor/releases/v0.4.0/src/cli/main.ts "$@"\n';

type Fake = {
  calls: string[];
  run: (argv: string[]) => Ran;
  wrapper: string;
};

function fake(
  installs: string | undefined,
  doctor = 0,
  latest = 'v0.5.0',
): Fake {
  const wrapper = join(mkdtempSync(join(tmpdir(), 'igor-up-')), 'igor');
  writeFileSync(wrapper, old);
  const calls: string[] = [];
  function run(argv: string[]): Ran {
    calls.push(argv[0] ?? '');
    if (argv[0] === 'gh') {
      return {
        code: latest === '' ? 1 : 0,
        out: `${latest}\n`,
      };
    }
    if (argv[0] === 'sh' && installs !== undefined) {
      writeFileSync(wrapper, installs);
    }
    return {
      code: argv[0] === wrapper ? doctor : 0,
      out: argv[0] === wrapper ? 'doctor said no\n' : '',
    };
  }
  return {
    calls,
    run,
    wrapper,
  };
}

const fresh = 'exec bun /data/igor/releases/v0.5.0/src/cli/main.ts "$@"\n';

test('a release is newer only when its version is higher', () => {
  expect(isNewer('v0.5.0', '0.4.0')).toBe(true);
  expect(isNewer('v0.4.1', '0.4.0+abc1234')).toBe(true);
  expect(isNewer('v1.0.0', '0.9.9')).toBe(true);
  expect(isNewer('v0.4.0', '0.4.0')).toBe(false);
  expect(isNewer('v0.3.9', '0.4.0')).toBe(false);
});

test('only an igor the installer placed upgrades itself', () => {
  expect(
    installedWrapper('/h/.local/share/igor/releases/v1/src/cli', '/h'),
  ).toBe('/h/.local/bin/igor');
  expect(installedWrapper('/opt/homebrew/igor/src/cli', '/h')).toBeUndefined();
  expect(
    upgrade({
      current: '0.4.0',
      run: fake(fresh).run,
    }).line,
  ).toBe(
    'igor upgrade updates an Igor the installer put in place; '
      + 'brew upgrade igor updates a Homebrew one',
  );
});

test('an upgrade installs the latest release and checks it', () => {
  const kit = fake(fresh);
  expect(
    upgrade({
      ...kit,
      current: '0.4.0',
    }),
  ).toEqual({
    code: 0,
    isNew: true,
    line: 'Igor upgraded from 0.4.0 to v0.5.0',
  });
  expect(readFileSync(kit.wrapper, 'utf8')).toBe(fresh);
  expect(
    upgrade({
      ...fake(fresh, 0, 'v0.4.0'),
      current: '0.4.0',
    }).line,
  ).toBe('Igor 0.4.0 is the latest');
  expect(
    upgrade({
      ...fake(fresh, 0, ''),
      current: '0.4.0',
    }).line,
  ).toBe('gh api repos/joshtronic/igor/releases/latest found no release');
});

test('a release that fails doctor or never lands rolls back', () => {
  const failing = fake(fresh, 1);
  expect(
    upgrade({
      ...failing,
      current: '0.4.0',
    }),
  ).toEqual({
    code: 1,
    line: 'v0.5.0 failed igor doctor; back on 0.4.0\ndoctor said no',
  });
  expect(readFileSync(failing.wrapper, 'utf8')).toBe(old);
  const missing = fake(undefined);
  const done = upgrade({
    ...missing,
    current: '0.4.0',
  });
  expect(done.line).toStartWith('v0.5.0 did not install; back on 0.4.0');
  expect(missing.calls).not.toContain(missing.wrapper);
});

test('an upgrade by hand on a server restarts the service', () => {
  const out: string[] = [];
  const kit = fake(fresh);
  expect(upgradeCommand(serverCtx(false, out), kit.run, kit.wrapper)).toBe(0);
  expect(kit.calls.at(-1)).toBe('systemctl');
  expect(out.at(-1)).toBe('the igor service restarted on it');
  const service = fake(fresh);
  upgradeCommand(serverCtx(true, []), service.run, service.wrapper);
  expect(service.calls).not.toContain('systemctl');
});

test('upgrade takes no arguments, and runs real commands', () => {
  const out: string[] = [];
  const ctx = serverCtx(false, out);
  expect(
    upgradeCommand(
      {
        ...ctx,
        args: [
          'now',
        ],
      },
      fake(fresh).run,
    ),
  ).toBe(2);
  expect(out).toEqual([
    'usage: igor upgrade',
  ]);
  expect(
    spawned([
      'sh',
      '-c',
      'echo out; echo err >&2; exit 3',
    ]),
  ).toEqual({
    code: 3,
    out: 'out\nerr\n',
  });
});

test('igor upgrade is a command', async () => {
  const ran = await createCli().run('upgrade', 'now');
  expect(ran).toEqual({
    code: 2,
    err: 'usage: igor upgrade',
    out: '',
  });
});
