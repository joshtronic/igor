import { expect, test } from 'bun:test';
import type { Audit } from './index.ts';
import { adviceReport, checkedAdvice } from './index.ts';

const known = 'GHSA-p6mc-m468-83gw';

const made = 'CVE-2099-0001';

function finding(over: object): object {
  return {
    confidence: 'high',
    evidence: 'lodash 4.17.20 is locked',
    file: 'package-lock.json',
    impact: 'prototype pollution',
    line: 12,
    remediation: 'update lodash',
    severity: 'high',
    status: 'confirmed',
    title: 'An old lodash',
    ...over,
  };
}

const said = {
  findings: [
    finding({
      evidence: `query built from input, like ${made}`,
      file: 'src/db.ts',
      severity: 'medium',
      status: 'suspected',
      title: 'Possible SQL injection',
    }),
    finding({
      advisory: known,
    }),
    finding({
      advisory: made,
      severity: 'critical',
      title: 'A made-up advisory',
    }),
  ],
  summary: `One old package; see ${made}.`,
};

test('advice keeps only advisory IDs the audits found', () => {
  const advice = checkedAdvice(said, [
    known,
  ]);
  expect(advice.unverified).toEqual([
    made,
  ]);
  expect(advice.summary).toBe('One old package; see an unverified advisory.');
  expect(
    advice.findings.map((f) => [
      f.severity,
      f.advisory ?? '-',
    ]),
  ).toEqual([
    [
      'critical',
      '-',
    ],
    [
      'high',
      known,
    ],
    [
      'medium',
      '-',
    ],
  ]);
  expect(
    JSON.stringify([
      advice.findings,
      advice.summary,
    ]),
  ).not.toContain(made);
});

test('an artifact with nothing in it is empty advice', () => {
  expect(checkedAdvice(null, [])).toEqual({
    findings: [],
    summary: '',
    unverified: [],
  });
});

const audits: Audit[] = [
  {
    advisories: [
      known,
    ],
    argv: [
      'npm',
      'audit',
      '--json',
    ],
    lockfile: 'package-lock.json',
    output: '{}',
    status: 'ran',
  },
  {
    advisories: [],
    argv: [
      'bun',
      'audit',
      '--json',
    ],
    lockfile: 'bun.lock',
    output: '{}',
    status: 'ran',
  },
  {
    advisories: [],
    argv: [
      'composer',
      'audit',
      '--format=json',
    ],
    lockfile: 'composer.lock',
    output: '',
    status: 'skipped',
  },
  {
    advisories: [],
    argv: [
      'bun',
      'audit',
      '--json',
    ],
    lockfile: 'bun.lock',
    output: 'timed out after 120s',
    status: 'failed',
  },
];

test('the report lists audits, then confirmed and suspected findings', () => {
  const report = adviceReport(
    'shop',
    '2026-12-29',
    audits,
    checkedAdvice(said, [
      known,
    ]),
  );
  expect(report.split('\n').filter((l) => /^#|^- /.test(l))).toEqual([
    '# Advice for shop, 2026-12-29',
    '## Audits',
    `- \`npm audit --json\` (package-lock.json): 1 advisory: ${known}`,
    '- `bun audit --json` (bun.lock): 0 advisories',
    '- `composer audit --format=json` (composer.lock): skipped, composer '
      + 'is not installed',
    '- `bun audit --json` (bun.lock): failed: timed out after 120s',
    '## Confirmed',
    '### critical: A made-up advisory',
    '### high: An old lodash',
    '## Suspected',
    '### medium: Possible SQL injection',
    '## Unverified IDs removed',
    `- ${made}`,
  ]);
  expect(report).toContain(
    `\`package-lock.json:12\` · confidence high · ${known}`,
  );
});

test('a report with no lockfile or findings says so', () => {
  const report = adviceReport('shop', '2026-12-29', [], checkedAdvice({}, []));
  expect(report).toContain('No lockfile to audit.');
  expect(report).toContain('## Confirmed\n\nNone.');
  expect(report).not.toContain('Unverified');
});
