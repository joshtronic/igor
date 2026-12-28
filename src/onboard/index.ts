import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { IgorError } from '../errors/index.ts';
import type { Engines } from '../machine/index.ts';
import type { Gates } from '../project/index.ts';
import { parseGates, verifiedLines, verifyGates } from '../project/index.ts';
import type { Opening } from '../session/index.ts';
import {
  ignorePlans,
  piSessionArgs,
  piSessionEnv,
  planMode,
  plansDir,
  sessionModel,
} from '../session/index.ts';

export type OnboardDeps = {
  ask: (question: string) => Promise<string | undefined>;
  out: (line: string) => void;
  stateDir: string;
  bin?: string;
  configDir?: string;
  engine?: Engines;
  piBin?: string;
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

function planText(repo: string): string {
  const dir = join(repo, plansDir);
  const docs = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .toSorted()
    : [];
  const text = docs.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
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
    return parseGates(`## Gates\n\n${block}\n`, 'the plan');
  } catch (error) {
    if (error instanceof IgorError) {
      return error.message;
    }
    throw error;
  }
}

function settle(deps: OnboardDeps, repo: string): Settled {
  const found = gatesIn(planText(repo));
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
  return deps.engine === 'pi'
    ? [
        deps.piBin ?? 'pi',
        ...sessionModel(deps.configDir),
        ...piSessionArgs(at),
      ]
    : [
        deps.bin ?? 'claude',
        ...sessionModel(deps.configDir),
        at.isNew ? '--session-id' : '--resume',
        at.id,
        '-n',
        at.name,
        ...planMode,
        ...at.prompt,
      ];
}

async function round(
  deps: OnboardDeps,
  repo: string,
  at: Opening,
): Promise<Settled> {
  const session = Bun.spawn(argvOf(deps, at), {
    cwd: repo,
    env:
      deps.engine === 'pi'
        ? piSessionEnv(repo, join(repo, plansDir))
        : process.env,
    stdio: [
      'inherit',
      'inherit',
      'inherit',
    ],
  });
  await session.exited;
  return settle(deps, repo);
}

export async function onboard(
  deps: OnboardDeps,
  repo: string,
): Promise<Gates | undefined> {
  const at: Opening = {
    id: randomUUID(),
    isNew: true,
    isSpec: true,
    name: `${basename(repo)} · onboarding`,
    prompt: [
      briefs().onboard ?? '',
    ],
  };
  ignorePlans(repo);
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
  const write = await deps.ask('Write these gates to AGENTS.md? [Y/n] ');
  return isYes(write) ? settled.gates : undefined;
}
