import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openRouterProblem, piModelsConfig } from '../advise/index.ts';
import type { PiSettings } from '../engine/index.ts';
import { extensionPath, scratchDir, settingsEnv } from '../engine/index.ts';
import { IgorError } from '../errors/index.ts';
import { readModels } from '../machine/index.ts';

export type Opening = {
  id: string;
  isNew: boolean;
  name: string;
  prompt: string[];
  plans?: string;
};

export const plansEnv = 'IGOR_PLANS';

export function planBrief(plans: string): string {
  return [
    'This is a planning session: do not change the code.',
    `Write the spec and the plan as markdown files in ${plans}/,`,
    'starting with a "# Title" line. Igor settles them when the operator',
    'exits.',
  ].join(' ');
}

export function piSessionArgs(opening: Opening, rules = ''): string[] {
  const prompt = [
    opening.plans ? planBrief(opening.plans) : '',
    rules,
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    '--session-id',
    opening.id,
    '-n',
    opening.name,
    '-e',
    extensionPath,
    ...(prompt === ''
      ? []
      : [
          '--append-system-prompt',
          prompt,
        ]),
    ...opening.prompt,
  ];
}

export function piSessionSettings(writable: string): PiSettings {
  return {
    fence: {
      writable,
      allowHosts: [],
    },
    isSession: true,
    maxTurns: 0,
    schema: {},
  };
}

type Terminal = {
  configDir?: string;
  piBin?: string;
};

export async function interactivePi(
  deps: Terminal,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined>,
): Promise<number> {
  const child = Bun.spawn(
    [
      deps.piBin ?? 'pi',
      ...sessionModel(deps.configDir, deps.piBin),
      ...args,
    ],
    {
      cwd,
      env,
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  return await child.exited;
}

export async function runSession(
  deps: Terminal,
  cwd: string,
  at: Opening,
  rules = '',
): Promise<number> {
  const writable = at.plans ?? cwd;
  mkdirSync(writable, {
    recursive: true,
  });
  using scratch = scratchDir();
  const file = join(scratch.path, 'pi.json');
  writeFileSync(file, JSON.stringify(piSessionSettings(writable)));
  return await interactivePi(deps, cwd, piSessionArgs(at, rules), {
    ...process.env,
    [plansEnv]: at.plans,
    [settingsEnv]: file,
  });
}

export function sessionModel(
  configDir: string | undefined,
  piBin?: string,
): string[] {
  const model =
    configDir === undefined ? undefined : readModels(configDir).session;
  const problem = openRouterProblem(model, {
    bins: {
      pi: piBin,
    },
    piModels: piModelsConfig,
  });
  if (problem !== undefined) {
    throw new IgorError('session', problem);
  }
  return model === undefined
    ? []
    : [
        '--model',
        model,
      ];
}
