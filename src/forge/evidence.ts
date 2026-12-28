import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitOutput, removeWorktree, signedEnv } from '../git/index.ts';

export type EvidenceCommands = {
  bodyCheck: string[];
  evidence: string[];
};

export type BodyRequest = {
  base: string;
  ci: string;
  head: string;
  intro: string;
  repo: string;
  scratch: string;
  sha: string;
  tooling: string;
};

export type Body =
  | {
      body: string;
      ok: true;
    }
  | {
      ok: false;
      out: string;
    };

type Ran = {
  code: number | null;
  err: string;
  out: string;
};

const evidenceTimeoutMs = 30 * 60 * 1_000;

function filled(cmd: string[], values: Record<string, string>): string[] {
  return cmd.map((arg) =>
    arg.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole),
  );
}

function ran(cmd: string[], cwd: string): Ran {
  const signed = signedEnv(cwd);
  if ('error' in signed) {
    return {
      code: 1,
      err: signed.error,
      out: '',
    };
  }
  const done = Bun.spawnSync(cmd, {
    cwd,
    env: signed.env,
    stderr: 'pipe',
    stdout: 'pipe',
    timeout: evidenceTimeoutMs,
  });
  return {
    code: done.exitCode,
    err: done.stderr.toString().trim(),
    out: done.stdout.toString().trim(),
  };
}

function refused(out: string): Body {
  return {
    out,
    ok: false,
  };
}

export function evidenceBody(cmds: EvidenceCommands, req: BodyRequest): Body {
  using cleanup = new DisposableStack();
  const dir = join(req.scratch, 'tooling');
  gitOutput(req.repo, [
    'worktree',
    'add',
    '-q',
    '--detach',
    dir,
    `origin/${req.tooling}`,
  ]);
  cleanup.defer(() => removeWorktree(req.repo, dir));
  const evidence = ran(
    filled(cmds.evidence, {
      base: `origin/${req.base}`,
      head: `origin/${req.head}`,
    }),
    dir,
  );
  if (evidence.code !== 0) {
    const why = `(exit ${evidence.code}): ${evidence.err}`;
    return refused(`the evidence command failed ${why}`);
  }
  const body = `${req.intro}\n\n${evidence.out}\n\n${req.ci}\n`;
  const file = join(req.scratch, 'body.md');
  writeFileSync(file, body);
  const checked = ran(
    filled(cmds.bodyCheck, {
      file,
      sha: req.sha,
    }),
    dir,
  );
  return checked.code === 0
    ? {
        body,
        ok: true,
      }
    : refused(`the body check refused it: ${checked.err || checked.out}`);
}
