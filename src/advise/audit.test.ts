import { expect, test } from 'bun:test';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuditDeps } from './index.ts';
import { advisoryIds, auditDeps, runAudits } from './index.ts';

const npmReport = JSON.stringify({
  vulnerabilities: {
    lodash: {
      via: [
        {
          url: 'https://github.com/advisories/GHSA-p6mc-m468-83gw',
        },
      ],
    },
  },
});

function deps(
  lockfiles: string[],
  tools: string[],
  out: string,
  isOk = true,
): AuditDeps {
  return {
    exists: (path): boolean => lockfiles.some((l) => path.endsWith(`/${l}`)),
    run: (): {
      isOk: boolean;
      out: string;
    } => ({
      isOk,
      out,
    }),
    which: (bin): string | null => (tools.includes(bin) ? bin : null),
  };
}

test('each lockfile runs its own audit and keeps the advisories', () => {
  const audits = runAudits(
    '/repo',
    deps(
      [
        'package-lock.json',
        'composer.lock',
      ],
      [
        'npm',
      ],
      npmReport,
    ),
  );
  expect(
    audits.map((a) => [
      a.argv.join(' '),
      a.status,
      a.advisories.join(','),
    ]),
  ).toEqual([
    [
      'npm audit --json',
      'ran',
      'GHSA-p6mc-m468-83gw',
    ],
    [
      'composer audit --format=json',
      'skipped',
      '',
    ],
  ]);
});

test('an audit that prints no JSON or stops has failed', () => {
  for (const [out, isOk, why] of [
    [
      'npm ERR! network',
      true,
      'JSON',
    ],
    [
      'timed out after 120s',
      false,
      'timed out',
    ],
  ] as const) {
    const [audit] = runAudits(
      '/repo',
      deps(
        [
          'bun.lock',
        ],
        [
          'bun',
        ],
        out,
        isOk,
      ),
    );
    expect(audit?.output).toContain(why);
    expect(audit?.status).toBe('failed');
    expect(audit?.advisories).toEqual([]);
  }
});

test('advisory IDs are only GHSA and CVE ones, once each', () => {
  expect(
    advisoryIds(
      'CVE-2025-12345 GHSA-p6mc-m468-83gw CVE-2025-12345 GHSA-aaaa-bbbb-cccc',
    ),
  ).toEqual([
    'CVE-2025-12345',
    'GHSA-p6mc-m468-83gw',
  ]);
});

test('the real audit runs in the project and fails a missing tool', () => {
  const dir = mkdtempSync(join(tmpdir(), 'igor-audit-'));
  const realAuditDeps = auditDeps();
  expect(realAuditDeps.exists(join(dir, 'bun.lock'))).toBe(false);
  expect(realAuditDeps.which('bun')).not.toBeNull();
  expect(
    realAuditDeps.run(
      [
        'bun',
        '-e',
        'console.log(JSON.stringify(process.cwd()))',
      ],
      dir,
    ),
  ).toEqual({
    isOk: true,
    out: `${JSON.stringify(realpathSync(dir))}\n`,
  });
  expect(
    realAuditDeps.run(
      [
        'igor-no-such-tool',
      ],
      dir,
    ).isOk,
  ).toBe(false);
});

test('an audit that runs too long is stopped', () => {
  const ran = auditDeps(50).run(
    [
      'bun',
      '-e',
      'await Bun.sleep(5000)',
    ],
    tmpdir(),
  );
  expect(ran).toEqual({
    isOk: false,
    out: 'timed out after 0.05s',
  });
});
