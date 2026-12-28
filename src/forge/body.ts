import { isRecord } from '../json/index.ts';

export type PrArtifacts = {
  grade?: unknown;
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

const sizeCap = 400;

function specPart(spec: Record<string, unknown>): string[] {
  const tests = records(spec.tests).map(
    (t) => `- ${String(t.name)}: catches ${String(t.catches)}`,
  );
  return [
    ...paragraph(spec.notes),
    ...section(
      'Done when',
      texts(spec.doneWhen).map((d) => `- ${d}`),
    ),
    ...section('Tests', tests),
  ];
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

const singular: Record<string, string> = {
  fail: 'fails',
  pass: 'passes',
};

function verb(count: number, word: string): string {
  return count === 1 ? (singular[word] ?? word) : word;
}

function sizeRow(proof: Record<string, unknown>): string {
  const added = Number(proof.added);
  const removed = Number(proof.removed);
  const cap = added + removed > sizeCap ? 'over' : 'under';
  return [
    `${counted(Number(proof.files), 'file')},`,
    `+${added} −${removed},`,
    `${cap} the ${sizeCap} cap`,
  ].join(' ');
}

function isOk(value: unknown): boolean {
  return isRecord(value) && value.ok === true;
}

function proofRow(redGreen: unknown): string {
  if (!isRecord(redGreen)) {
    return String(redGreen ?? 'not run');
  }
  const added = texts(redGreen.added).length;
  const count = added > 0 ? added : texts(redGreen.tests).length;
  const named = counted(count, added > 0 ? 'new test' : 'changed test');
  const head = isOk(redGreen.head)
    ? `${verb(count, 'pass')} on head ✅`
    : `${verb(count, 'fail')} on head ❌`;
  if (!(isOk(redGreen.head) && isRecord(redGreen.base))) {
    return `${named}: ${head}`;
  }
  return isOk(redGreen.base)
    ? `${named}: ${verb(count, 'pass')} on base ❌`
    : `${named}: ${verb(count, 'fail')} on base ❌ → ${head}`;
}

function proofRows(proof: Record<string, unknown>): string {
  const parts = isRecord(proof.parts) ? Object.entries(proof.parts) : [];
  return [
    proofRow(proof.redGreen),
    ...parts.map(([name, part]) => `${name}: ${proofRow(part)}`),
  ].join(' · ');
}

function reviewRow(grade: unknown): string | undefined {
  if (!isRecord(grade)) {
    return undefined;
  }
  const notes = records(grade.lenses).flatMap((lens) => records(lens.notes));
  const at = notes.map((n) => `${String(n.file)}:${String(n.line)}`);
  return notes.length === 0
    ? `grade ${String(grade.grade)} · no notes`
    : `grade ${String(grade.grade)} · ${counted(notes.length, 'note')} `
        + `(${at.join(', ')})`;
}

function coverageRow(coverage: unknown): string | undefined {
  if (!isRecord(coverage)) {
    return typeof coverage === 'string' ? coverage : undefined;
  }
  const covered = Number(coverage.covered);
  const tracked = Number(coverage.tracked);
  return tracked === 0
    ? 'no changed lines in the report'
    : `${covered} of ${counted(tracked, 'changed line')} `
        + `(${Math.round((covered / tracked) * 100)}%)`;
}

function clonesRow(clones: unknown): string | undefined {
  if (!Array.isArray(clones)) {
    return undefined;
  }
  const copies = records(clones).map(
    (c) => `${String(c.at)} copies ${String(c.from)}`,
  );
  return copies.length === 0 ? 'no copied code' : copies.join(' · ');
}

const shown = 5;

function callersRow(callers: unknown): string | undefined {
  if (!Array.isArray(callers)) {
    return undefined;
  }
  const named = records(callers).map((c) => {
    const at = Array.isArray(c.at) ? c.at.map(String) : [];
    const more = at.length > shown ? ` +${at.length - shown} more` : '';
    return at.length === 0
      ? `${String(c.name)}: none`
      : `${String(c.name)}: ${at.slice(0, shown).join(', ')}${more}`;
  });
  return named.length === 0 ? 'no changed functions' : named.join(' · ');
}

function gatesRow(proof: Record<string, unknown>): string {
  return records(proof.gates)
    .map((g) => `${String(g.name)} ${g.ok === true ? '✅' : '❌'}`)
    .join(' · ');
}

function provenRows(proof: unknown): [
  string,
  unknown,
][] {
  return isRecord(proof)
    ? [
        [
          'Size',
          sizeRow(proof),
        ],
        [
          'Gates',
          gatesRow(proof),
        ],
        [
          'Proof',
          proofRows(proof),
        ],
        [
          'Coverage',
          coverageRow(proof.coverage),
        ],
        [
          'Clones',
          clonesRow(proof.clones),
        ],
        [
          'Callers (matching by name)',
          callersRow(proof.callers),
        ],
      ]
    : [];
}

export function scorecard(artifacts: PrArtifacts, ci: string): string[] {
  const { proof, spec } = artifacts;
  const rows = [
    [
      'Intent',
      isRecord(spec) ? spec.goal : undefined,
    ],
    ...provenRows(proof),
    [
      'CI',
      ci,
    ],
    [
      'Review',
      reviewRow(artifacts.grade),
    ],
  ];
  return [
    '| | |',
    '|---|---|',
    ...rows
      .filter(([, value]) => typeof value === 'string' && value !== '')
      .map(([name, value]) => `| ${name} | ${String(value)} |`),
    '',
  ];
}

const ciRunning = '⏳ running';

export function prBody(
  itemId: number,
  artifacts: PrArtifacts,
  ci = ciRunning,
): string {
  return [
    ...scorecard(artifacts, ci),
    ...(isRecord(artifacts.spec) ? specPart(artifacts.spec) : []),
    `Opened by Igor for item #${itemId}.`,
    '',
  ].join('\n');
}
