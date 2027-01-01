import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { basename } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { IgorError } from '../errors/index.ts';
import type { Gates } from '../project/index.ts';
import { parseGatePlan, verifiedLines, verifyGates } from '../project/index.ts';
import type { Opening } from '../session/index.ts';
import {
  piSessionArgs,
  piSessionEnv,
  planFiles,
  plansDir,
  sessionModel,
} from '../session/index.ts';

export type OnboardDeps = {
  ask: (question: string) => Promise<string | undefined>;
  out: (line: string) => void;
  stateDir: string;
  configDir?: string;
  piBin?: string;
};

type Planning = Opening & {
  plans: string;
};

type Settled =
  | {
      gates: Gates;
    }
  | {
      problem: string;
    };

const gatesBlock = /```gates\n[\s\S]*?```/;

function isYes(answer: string | undefined): boolean {
  return answer !== undefined && !/^n/i.test(answer.trim());
}

function planText(dir: string): string {
  const text = Object.values(planFiles(dir)).join('\n');
  rmSync(dir, {
    force: true,
    recursive: true,
  });
  return text;
}

function gatesIn(text: string): Gates | string {
  const block = text.match(gatesBlock)?.[0];
  if (block === undefined) {
    return "the session's plan had no gates block";
  }
  try {
    return parseGatePlan(`## Gates\n\n${block}\n`, 'the plan');
  } catch (error) {
    if (error instanceof IgorError) {
      return error.message;
    }
    throw error;
  }
}

function settle(deps: OnboardDeps, repo: string, plans: string): Settled {
  const found = gatesIn(planText(plans));
  if (typeof found === 'string') {
    deps.out(found);
    return {
      problem: found,
    };
  }
  const lines = verifiedLines(verifyGates(repo, found, deps.stateDir));
  for (const line of lines) {
    deps.out(line);
  }
  return lines.some((line) => line.startsWith('❌'))
    ? {
        problem: lines.join('\n'),
      }
    : {
        gates: found,
      };
}

function argvOf(deps: OnboardDeps, at: Opening): string[] {
  return [
    deps.piBin ?? 'pi',
    ...sessionModel(deps.configDir, deps.piBin),
    ...piSessionArgs(at),
  ];
}

async function round(
  deps: OnboardDeps,
  repo: string,
  at: Planning,
): Promise<Settled> {
  const { plans } = at;
  const session = Bun.spawn(argvOf(deps, at), {
    cwd: repo,
    env: piSessionEnv(repo, plans),
    stdio: [
      'inherit',
      'inherit',
      'inherit',
    ],
  });
  await session.exited;
  return settle(deps, repo, plans);
}

export async function onboard(
  deps: OnboardDeps,
  repo: string,
): Promise<Gates | undefined> {
  const id = randomUUID();
  const at: Planning = {
    id,
    isNew: true,
    name: `${basename(repo)} · onboarding`,
    plans: plansDir(deps.stateDir, `onboard-${id}`),
    prompt: [
      briefs().onboard ?? '',
    ],
  };
  let settled = await round(deps, repo, at);
  while ('problem' in settled) {
    const again = await deps.ask(
      'Reopen the session with the failures? [Y/n] ',
    );
    if (!isYes(again)) {
      return undefined;
    }
    settled = await round(deps, repo, {
      ...at,
      isNew: false,
      prompt: [
        settled.problem,
      ],
    });
  }
  const write = await deps.ask('Save these gates? [Y/n] ');
  return isYes(write) ? settled.gates : undefined;
}
