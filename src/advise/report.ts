import { isRecord } from '../json/index.ts';
import type { Audit } from './audit.ts';
import { advisoryIds } from './audit.ts';

export type Finding = {
  confidence: string;
  evidence: string;
  file: string;
  impact: string;
  line: number;
  remediation: string;
  severity: string;
  status: string;
  title: string;
  advisory?: string;
};

export type Advice = {
  findings: Finding[];
  summary: string;
  unverified: string[];
};

const severities = [
  'critical',
  'high',
  'medium',
  'low',
];

function scrubber(
  known: string[],
  unverified: Set<string>,
): (text: unknown) => string {
  return (text: unknown): string => {
    let said = String(text ?? '');
    for (const id of advisoryIds(said).filter((i) => !known.includes(i))) {
      unverified.add(id);
      said = said.replaceAll(id, 'an unverified advisory');
    }
    return said;
  };
}

function findingOf(raw: unknown, scrub: (text: unknown) => string): Finding {
  const field = isRecord(raw) ? raw : {};
  const advisory = scrub(field.advisory);
  return {
    confidence: String(field.confidence),
    evidence: scrub(field.evidence),
    file: String(field.file),
    impact: scrub(field.impact),
    line: Number(field.line),
    remediation: scrub(field.remediation),
    severity: String(field.severity),
    status: String(field.status),
    title: scrub(field.title),
    ...(advisoryIds(advisory).length > 0
      ? {
          advisory,
        }
      : {}),
  };
}

export function checkedAdvice(artifact: unknown, known: string[]): Advice {
  const said = isRecord(artifact) ? artifact : {};
  const unverified = new Set<string>();
  const scrub = scrubber(known, unverified);
  const findings = (Array.isArray(said.findings) ? said.findings : [])
    .map((f) => findingOf(f, scrub))
    .sort(
      (a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity),
    );
  return {
    findings,
    summary: scrub(said.summary),
    unverified: [
      ...unverified,
    ].sort(),
  };
}

function auditLine(audit: Audit): string {
  const head = `- \`${audit.argv.join(' ')}\` (${audit.lockfile}): `;
  if (audit.status === 'skipped') {
    return `${head}skipped, ${audit.argv[0]} is not installed`;
  }
  if (audit.status === 'failed') {
    return `${head}failed: ${audit.output}`;
  }
  const ids = audit.advisories;
  const count = `${ids.length} ${ids.length === 1 ? 'advisory' : 'advisories'}`;
  return `${head}${count}${ids.length ? `: ${ids.join(', ')}` : ''}`;
}

function findingLines(finding: Finding): string[] {
  const advisory = finding.advisory ? ` · ${finding.advisory}` : '';
  return [
    `### ${finding.severity}: ${finding.title}`,
    '',
    `\`${finding.file}:${finding.line}\` · `
      + `confidence ${finding.confidence}${advisory}`,
    '',
    `**Evidence:** ${finding.evidence}`,
    '',
    `**Impact:** ${finding.impact}`,
    '',
    `**Fix:** ${finding.remediation}`,
    '',
  ];
}

function section(title: string, findings: Finding[]): string[] {
  return [
    `## ${title}`,
    '',
    ...(findings.length
      ? findings.flatMap(findingLines)
      : [
          'None.',
          '',
        ]),
  ];
}

function withStatus(advice: Advice, status: string): Finding[] {
  return advice.findings.filter((f) => f.status === status);
}

export function adviceReport(
  project: string,
  date: string,
  audits: Audit[],
  advice: Advice,
): string {
  return [
    `# Advice for ${project}, ${date}`,
    '',
    advice.summary,
    '',
    '## Audits',
    '',
    ...(audits.length
      ? audits.map(auditLine)
      : [
          'No lockfile to audit.',
        ]),
    '',
    ...section('Confirmed', withStatus(advice, 'confirmed')),
    ...section('Suspected', withStatus(advice, 'suspected')),
    ...(advice.unverified.length
      ? [
          '## Unverified IDs removed',
          '',
          ...advice.unverified.map((id) => `- ${id}`),
          '',
        ]
      : []),
  ].join('\n');
}
