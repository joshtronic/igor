import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withoutGitVars } from '../git/index.ts';
import type { Command, ProjectConfig } from '../project/index.ts';

export type GateResult = {
  exitCode: number | null;
  log: string;
  name: string;
  ok: boolean;
  timedOut: boolean;
};

function logPath(logDir: string, index: number, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return join(logDir, `${index + 1}-${slug}.log`);
}

function runOne(
  gate: Command,
  worktree: string,
  log: string,
  timeout: number,
): GateResult {
  const result = {
    log,
    exitCode: null,
    name: gate.name,
    ok: false,
    timedOut: false,
  };
  try {
    const ran = Bun.spawnSync(gate.cmd, {
      timeout,
      cwd: worktree,
      env: withoutGitVars(),
      stderr: 'pipe',
      stdout: 'pipe',
    });
    const timedOut = ran.exitedDueToTimeout === true;
    const stopped = timedOut ? `\ntimed out after ${timeout / 1_000}s\n` : '';
    writeFileSync(
      log,
      `${ran.stdout.toString()}${ran.stderr.toString()}${stopped}`,
    );
    return {
      ...result,
      timedOut,
      exitCode: ran.exitCode,
      ok: ran.exitCode === 0,
    };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    writeFileSync(log, `not found: ${gate.cmd[0]}\n${why}\n`);
    return result;
  }
}

export function runGates(
  cfg: Pick<ProjectConfig, 'checks' | 'gates'>,
  worktree: string,
  logDir: string,
  timeoutMs = 600_000,
): GateResult[] {
  mkdirSync(logDir, {
    recursive: true,
  });
  return [
    ...cfg.gates,
    ...cfg.checks,
  ].map((gate, i) =>
    runOne(gate, worktree, logPath(logDir, i, gate.name), timeoutMs),
  );
}

export type FastRun = {
  ok: boolean;
  out: string;
};

function quoted(file: string): string {
  return `'${file.replaceAll("'", "'\\''")}'`;
}

export function runFast(
  command: string,
  worktree: string,
  files: string[],
  timeout = 60_000,
): FastRun {
  const line = command.replaceAll('{files}', files.map(quoted).join(' '));
  const ran = Bun.spawnSync(
    [
      'sh',
      '-c',
      line,
    ],
    {
      timeout,
      cwd: worktree,
      env: withoutGitVars(),
      stderr: 'pipe',
      stdout: 'pipe',
    },
  );
  return {
    ok: ran.exitCode === 0,
    out: `${ran.stdout.toString()}${ran.stderr.toString()}`.trim(),
  };
}

export function withFiles(gate: Command, files: string[]): Command {
  const [shell = 'sh', flag = '-c', line = ''] = gate.cmd;
  return {
    cmd: [
      shell,
      flag,
      `${line} ${files.map(quoted).join(' ')}`,
    ],
    name: gate.name,
  };
}
