import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Printed = {
  code: number;
  out: string;
};

function output(cwd: string, command: string[]): Printed {
  const ran = Bun.spawnSync(command, {
    cwd,
    stderr: 'pipe',
    stdout: 'pipe',
  });
  return {
    code: ran.exitCode ?? 1,
    out: `${ran.stdout.toString()}${ran.stderr.toString()}`.trim(),
  };
}

function runFor(root: string, gh: string, sha: string): string {
  return output(root, [
    gh,
    'run',
    'list',
    '--commit',
    sha,
    '--workflow',
    'check',
    '--event',
    'pull_request',
    '--limit',
    '1',
    '--json',
    'databaseId',
    '--jq',
    '.[0].databaseId',
  ]).out;
}

function downloaded(root: string, gh: string, id: string): Printed {
  using cleanup = new DisposableStack();
  const dir = mkdtempSync(join(tmpdir(), 'igor-ci-evidence-'));
  cleanup.defer(() =>
    rmSync(dir, {
      force: true,
      recursive: true,
    }),
  );
  output(root, [
    gh,
    'run',
    'download',
    id,
    '-n',
    'evidence',
    '-D',
    dir,
  ]);
  const file = join(dir, 'evidence.md');
  return existsSync(file)
    ? {
        code: 0,
        out: readFileSync(file, 'utf8'),
      }
    : {
        code: 1,
        out: `run ${id} has no evidence artifact`,
      };
}

export function ciEvidence(root: string, head: string, gh = 'gh'): Printed {
  const parsed = output(root, [
    'git',
    'rev-parse',
    '--verify',
    '--quiet',
    head,
  ]);
  if (parsed.code !== 0) {
    return {
      code: 1,
      out: `no commit ${head}`,
    };
  }
  const sha = parsed.out;
  const id = runFor(root, gh, sha);
  if (
    [
      '',
      'null',
    ].includes(id)
  ) {
    return {
      code: 1,
      out: `no CI run for ${sha.slice(0, 7)}`,
    };
  }
  return downloaded(root, gh, id);
}
