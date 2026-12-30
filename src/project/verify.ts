import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gitOutput, removeWorktree, withoutGitVars } from '../git/index.ts';
import type { GateRole, Gates } from './agents.ts';
import { gateRoles } from './agents.ts';
import { plantFailing, unplant } from './sabotage.ts';

export type Verified = {
  gate: GateRole;
  log: string;
  ok: boolean;
  skipped?: string;
};

const fastFiles = 5;

const tailLines = 20;

const passedLines = 5;

const gateTimeoutMs = 10 * 60 * 1_000;

function quoted(file: string): string {
  return `'${file.replaceAll("'", "'\\''")}'`;
}

function lastFiles(worktree: string): string[] {
  const names =
    gitOutput(worktree, [
      'show',
      '--name-only',
      '--format=',
      'HEAD',
    ]) ?? '';
  return names
    .split('\n')
    .filter((f) => f !== '' && existsSync(join(worktree, f)))
    .slice(0, fastFiles);
}

function baseOf(repo: string): string {
  const head = gitOutput(repo, [
    'symbolic-ref',
    '--short',
    'refs/remotes/origin/HEAD',
  ])?.trim();
  return head || 'HEAD';
}

function ran(gate: GateRole, command: string, worktree: string): Verified {
  const done = Bun.spawnSync(
    [
      'sh',
      '-c',
      command,
    ],
    {
      cwd: worktree,
      env: withoutGitVars(),
      stderr: 'pipe',
      stdout: 'pipe',
      timeout: gateTimeoutMs,
    },
  );
  return {
    gate,
    log: `${done.stdout.toString()}${done.stderr.toString()}`.trim(),
    ok: done.exitCode === 0,
  };
}

function provedTests(command: string, worktree: string): Verified {
  const first = ran('tests', command, worktree);
  const planted = first.ok ? plantFailing(worktree) : undefined;
  if (planted === undefined) {
    return first;
  }
  const again = ran('tests', command, worktree);
  unplant(worktree, planted);
  return again.ok
    ? {
        gate: 'tests',
        log:
          `${again.log}\n\nthe tests gate still passed with a failing `
          + `test added at ${planted.path}: it does not run the tests`,
        ok: false,
      }
    : {
        ...first,
        log:
          `${first.log}\n\na failing test added at ${planted.path} `
          + 'made it fail, as it should',
      };
}

function verifyOne(
  gate: GateRole,
  command: string,
  worktree: string,
): Verified {
  if (gate === 'tests') {
    return provedTests(command, worktree);
  }
  if (gate !== 'fast') {
    return ran(gate, command, worktree);
  }
  const files = lastFiles(worktree);
  if (files.length === 0) {
    return {
      gate,
      log: '',
      ok: true,
      skipped: 'no files to try',
    };
  }
  return ran(
    gate,
    command.replaceAll('{files}', files.map(quoted).join(' ')),
    worktree,
  );
}

export function verifyGates(
  repo: string,
  gates: Gates,
  stateDir: string,
): Verified[] {
  using cleanup = new DisposableStack();
  const parent = join(stateDir, 'verify');
  mkdirSync(parent, {
    recursive: true,
  });
  const worktree = mkdtempSync(join(parent, 'gates-'));
  rmSync(worktree, {
    recursive: true,
  });
  gitOutput(repo, [
    'worktree',
    'add',
    '-q',
    '--detach',
    worktree,
    baseOf(repo),
  ]);
  cleanup.defer(() => removeWorktree(repo, worktree));
  return gateRoles.flatMap((gate) => {
    const command = gates[gate];
    return command === undefined
      ? []
      : [
          verifyOne(gate, command, worktree),
        ];
  });
}

function lineOf(one: Verified): string {
  if (one.skipped !== undefined) {
    return `– ${one.gate}: ${one.skipped}`;
  }
  return `${one.ok ? '✅' : '❌'} ${one.gate}`;
}

function tailOf(one: Verified): string[] {
  if (one.ok && one.log === '') {
    return [];
  }
  return [
    '',
    `${one.gate}:`,
    ...one.log.split('\n').slice(one.ok ? -passedLines : -tailLines),
  ];
}

export function verifiedLines(verified: Verified[]): string[] {
  return [
    ...verified.map(lineOf),
    ...verified.flatMap(tailOf),
  ];
}
