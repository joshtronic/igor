import { signedEnv, withoutGitVars } from './github-app.ts';

export type Ran = {
  ok: boolean;
  out: string;
};

export { withoutGitVars };

const remoteVerbs = [
  'clone',
  'fetch',
  'ls-remote',
  'pull',
  'push',
];

export function run(
  dir: string,
  args: string[],
  extra: Record<string, string> = {},
): Ran {
  const signed = remoteVerbs.includes(args[0] ?? '')
    ? signedEnv(dir)
    : {
        env: withoutGitVars(),
      };
  if ('error' in signed) {
    return {
      ok: false,
      out: signed.error,
    };
  }
  const env = {
    ...signed.env,
    ...extra,
  };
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
