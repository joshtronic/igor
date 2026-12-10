import { isRecord } from '../json/index.ts';

export type PrArtifacts = {
  proof?: unknown;
  spec?: unknown;
};

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function paragraph(value: unknown): string[] {
  return typeof value === 'string'
    ? [
        value,
        '',
      ]
    : [];
}

function section(title: string, rows: string[]): string[] {
  return rows.length === 0
    ? []
    : [
        `## ${title}`,
        '',
        ...rows,
        '',
      ];
}

function specPart(spec: Record<string, unknown>): string[] {
  const tests = records(spec.tests).map(
    (t) => `- ${String(t.name)}: catches ${String(t.catches)}`,
  );
  return [
    ...paragraph(spec.goal),
    ...paragraph(spec.notes),
    ...section(
      'Done when',
      texts(spec.doneWhen).map((d) => `- ${d}`),
    ),
    ...section('Tests', tests),
  ];
}

function proofPart(proof: Record<string, unknown>): string[] {
  const gates = records(proof.gates).map(
    (g) => `- ${g.ok === true ? '✅' : '❌'} ${String(g.name)}`,
  );
  const files = Number(proof.files);
  const tests = texts(proof.testFiles);
  const changed = [
    `${files} file${files === 1 ? '' : 's'} changed,`,
    `+${Number(proof.added)} −${Number(proof.removed)}.`,
    `Test files: ${tests.length === 0 ? 'none' : tests.join(', ')}.`,
  ].join(' ');
  return [
    ...section('Gates', gates),
    ...section('Proof', [
      changed,
    ]),
  ];
}

export function prBody(itemId: number, artifacts: PrArtifacts): string {
  return [
    ...(isRecord(artifacts.spec) ? specPart(artifacts.spec) : []),
    ...(isRecord(artifacts.proof) ? proofPart(artifacts.proof) : []),
    `Opened by Igor for item #${itemId}.`,
    '',
  ].join('\n');
}
