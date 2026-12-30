import { existsSync, readFileSync } from 'node:fs';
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

export function checkedGate(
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
    gates[role] = checkedGate(role, command, fail);
  }
  return gates;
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

export function gatesFrom(gates: Gates): {
  gates: Command[];
  fast?: string;
  run?: string;
} {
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
