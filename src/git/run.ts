import type { Signed } from './github-app.ts';
import { signedEnv, withoutGitVars } from './github-app.ts';
import { botEnv } from './github-bot.ts';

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

const commitVerbs = [
  'commit',
  'commit-tree',
  'merge',
];

function verbOf(args: string[]): string {
  return (
    args.find((arg, at) => !arg.startsWith('-') && args[at - 1] !== '-c') ?? ''
  );
}

function signedFor(dir: string, args: string[]): Signed {
  const verb = verbOf(args);
  if (remoteVerbs.includes(verb)) {
    return signedEnv(dir);
  }
  return commitVerbs.includes(verb)
    ? signedEnv(dir, botEnv)
    : {
        env: withoutGitVars(),
      };
}

export function run(
  dir: string,
  args: string[],
  extra: Record<string, string> = {},
): Ran {
  const signed = signedFor(dir, args);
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
      ...(commitVerbs.includes(verbOf(args))
        ? [
            '-c',
            'commit.gpgsign=false',
          ]
        : []),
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
