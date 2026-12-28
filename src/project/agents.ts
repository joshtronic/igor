import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';

export const gateRoles = [
  'install',
  'fast',
  'run',
  'lint',
  'types',
  'tests',
] as const;

export type GateRole = (typeof gateRoles)[number];

export type Gates = Partial<Record<GateRole, string>>;

export type Command = {
  cmd: string[];
  name: string;
};

export const agentsLimit = 200;

const heading = '## Gates';

const fence = '```';

const filesSlot = '{files}';

export function isGateRole(value: string): value is GateRole {
  return gateRoles.some((role) => role === value);
}

function sectionBounds(lines: string[]):
  | [
      number,
      number,
    ]
  | undefined {
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start < 0) {
    return undefined;
  }
  const next = lines.findIndex(
    (l, index) => index > start && l.startsWith('## '),
  );
  return [
    start,
    next < 0 ? lines.length : next,
  ];
}

function blockOf(section: string[], fail: (why: string) => never): string[] {
  const opens = section.flatMap((l, index) =>
    l.trim() === `${fence}gates`
      ? [
          index,
        ]
      : [],
  );
  if (opens.length === 0) {
    fail('no gates block');
  }
  if (opens.length > 1) {
    fail('one gates block only');
  }
  const open = opens[0] ?? 0;
  const close = section.findIndex(
    (l, index) => index > open && l.trim() === fence,
  );
  return section.slice(open + 1, close < 0 ? section.length : close);
}

function checked(
  role: GateRole,
  command: string,
  fail: (why: string) => never,
): string {
  const hasSlot = command.includes(filesSlot);
  if (role === 'fast' && !hasSlot) {
    fail(`fast needs ${filesSlot}`);
  }
  if (role !== 'fast' && hasSlot) {
    fail(`only fast takes ${filesSlot}`);
  }
  return command;
}

export function parseGates(text: string, path: string): Gates {
  function fail(why: string): never {
    throw new IgorError('project', `${path}: ${why}`);
  }
  const lines = text.split('\n');
  if (lines.length > agentsLimit) {
    fail(`over ${agentsLimit} lines; trim it`);
  }
  const bounds = sectionBounds(lines) ?? fail(`no ${heading} section`);
  const gates: Gates = {};
  for (const raw of blockOf(lines.slice(...bounds), fail)) {
    const line = raw.trim();
    const colon = line.indexOf(':');
    const role = line.slice(0, colon).trim();
    const command = line.slice(colon + 1).trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    if (colon < 0 || command === '') {
      fail(`bad gate line: ${line}`);
    }
    if (!isGateRole(role)) {
      return fail(`unknown gate role ${role}`);
    }
    if (gates[role] !== undefined) {
      fail(`${role} twice`);
    }
    gates[role] = checked(role, command, fail);
  }
  return gates;
}

export function gatesSection(gates: Gates): string {
  return [
    heading,
    '',
    'Igor runs these; one `role: command` per line.',
    '',
    `${fence}gates`,
    ...gateRoles.flatMap((role) => {
      const command = gates[role];
      return command === undefined
        ? []
        : [
            `${role}: ${command}`,
          ];
    }),
    fence,
    '',
  ].join('\n');
}

export function withGates(text: string, gates: Gates): string {
  const section = gatesSection(gates);
  const lines = text.split('\n');
  const bounds = sectionBounds(lines);
  if (bounds) {
    const [start, end] = bounds;
    const after = lines.slice(end).join('\n');
    return [
      ...lines.slice(0, start),
      section,
      ...(after === ''
        ? []
        : [
            after,
          ]),
    ].join('\n');
  }
  if (text.trim() === '') {
    return section;
  }
  const gap = text.endsWith('\n') ? '\n' : '\n\n';
  return `${text}${gap}${section}`;
}

export function agentsFile(repo: string): string {
  return join(repo, 'AGENTS.md');
}

export function hasGatesSection(repo: string): boolean {
  const path = agentsFile(repo);
  return (
    existsSync(path)
    && sectionBounds(readFileSync(path, 'utf8').split('\n')) !== undefined
  );
}

export function readGates(repo: string): Gates {
  const path = agentsFile(repo);
  if (!existsSync(path)) {
    throw new IgorError('project', `${path}: no AGENTS.md; run igor init`);
  }
  return parseGates(readFileSync(path, 'utf8'), path);
}

export function writeGates(repo: string, gates: Gates): void {
  const path = agentsFile(repo);
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  writeFileSync(path, withGates(text, gates));
}

const notGates: GateRole[] = [
  'fast',
  'run',
];

export function gateCommands(gates: Gates): Command[] {
  return gateRoles.flatMap((role) => {
    const command = gates[role];
    return notGates.includes(role) || command === undefined
      ? []
      : [
          {
            cmd: [
              'sh',
              '-c',
              command,
            ],
            name: role,
          },
        ];
  });
}

export function gatesConfig(repo: string): {
  gates: Command[];
  fast?: string;
  run?: string;
} {
  const gates = readGates(repo);
  return {
    ...(gates.run === undefined
      ? {}
      : {
          run: gates.run,
        }),
    ...(gates.fast === undefined
      ? {}
      : {
          fast: gates.fast,
        }),
    gates: gateCommands(gates),
  };
}

export function placeGates(repo: string, gates: Gates): () => void {
  if (!hasGatesSection(repo)) {
    return () => writeGates(repo, gates);
  }
  if (Object.keys(gates).length > 0) {
    throw new IgorError(
      'project',
      'AGENTS.md already has gates; change them there',
    );
  }
  return () => undefined;
}
