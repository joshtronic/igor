import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRouterProblem, piModelsConfig } from '../advise/index.ts';
import type { PiSettings } from '../engine/index.ts';
import { extensionPath, settingsEnv } from '../engine/index.ts';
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
    '-e',
    join(import.meta.dir, '../engine/pi-retry.ts'),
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

export function piSessionEnv(
  worktree: string,
  plans: string | undefined,
): Record<string, string | undefined> {
  const writable = plans ?? worktree;
  mkdirSync(writable, {
    recursive: true,
  });
  const file = join(mkdtempSync(join(tmpdir(), 'igor-session-')), 'pi.json');
  writeFileSync(file, JSON.stringify(piSessionSettings(writable)));
  return {
    ...process.env,
    [plansEnv]: plans,
    [settingsEnv]: file,
  };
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
