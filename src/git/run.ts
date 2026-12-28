import { withoutGitVars } from './github-app.ts';

export type Ran = {
  ok: boolean;
  out: string;
};

export { withoutGitVars };

export function run(dir: string, args: string[], env = withoutGitVars()): Ran {
  const ran = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      ...args,
    ],
    {
      env,
      stderr: 'pipe',
      stdout: 'pipe',
    },
  );
  const out = `${ran.stdout.toString()}${ran.stderr.toString()}`.trim();
  return {
    out,
    ok: ran.exitCode === 0,
  };
}

export function gitOutput(dir: string, args: string[]): string | undefined {
  const ran = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      ...args,
    ],
    {
      env: withoutGitVars(),
    },
  );
  return ran.exitCode === 0 ? ran.stdout.toString() : undefined;
}

export function identity(repo: string): string[] {
  if (
    run(repo, [
      'config',
      'user.email',
    ]).ok
  ) {
    return [];
  }
  return [
    '-c',
    'user.name=Igor',
    '-c',
    'user.email=noreply@igor.bot',
  ];
}

export function diffRows(dir: string, mode: string, range: string): string[][] {
  return run(dir, [
    'diff',
    mode,
    '--no-renames',
    range,
  ])
    .out.split('\n')
    .filter(Boolean)
    .map((row) => row.split('\t'));
}
