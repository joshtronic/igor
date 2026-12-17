import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { briefs } from '../briefs/index.ts';
import { IgorError } from '../errors/index.ts';
import type { Gates } from '../project/index.ts';
import { parseGates, verifiedLines, verifyGates } from '../project/index.ts';
import { ignorePlans, planMode, plansDir } from '../session/index.ts';

export type OnboardDeps = {
  ask: (question: string) => Promise<string | undefined>;
  out: (line: string) => void;
  stateDir: string;
  bin?: string;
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

async function round(
  deps: OnboardDeps,
  repo: string,
  args: string[],
): Promise<Settled> {
  const claude = Bun.spawn(
    [
      deps.bin ?? 'claude',
      ...args,
    ],
    {
      cwd: repo,
      stdio: [
        'inherit',
        'inherit',
        'inherit',
      ],
    },
  );
  await claude.exited;
  return settle(deps, repo);
}

export async function onboard(
  deps: OnboardDeps,
  repo: string,
): Promise<Gates | undefined> {
  const name = `${basename(repo)} · onboarding`;
  const names = [
    '--remote-control',
    name,
    '-n',
    name,
    ...planMode,
  ];
  const sessionId = randomUUID();
  ignorePlans(repo);
  let settled = await round(deps, repo, [
    '--session-id',
    sessionId,
    ...names,
    briefs().onboard ?? '',
  ]);
  while ('problem' in settled) {
    const again = await deps.ask(
      'Reopen the session with the failures? [Y/n] ',
    );
    if (!isYes(again)) {
      return undefined;
    }
    settled = await round(deps, repo, [
      '--resume',
      sessionId,
      ...names,
      settled.problem,
    ]);
  }
  const write = await deps.ask('Write these gates to AGENTS.md? [Y/n] ');
  return isYes(write) ? settled.gates : undefined;
}
