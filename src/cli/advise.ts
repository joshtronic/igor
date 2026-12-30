import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Advice, Audit } from '../advise/index.ts';
import {
  adviceReport,
  checkedAdvice,
  keyProblem,
  piModelsConfig,
  routingProblem,
  runAudits,
} from '../advise/index.ts';
import type { RunResult } from '../engine/index.ts';
import { piEngine } from '../engine/index.ts';
import { readModels } from '../machine/index.ts';
import { formatProblem, schemaFor } from '../runner/index.ts';
import type { Project } from '../store/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

const tools = [
  'read',
  'grep',
  'find',
  'ls',
];

const brief = [
  'This run advises on the security of this project and its',
  'dependencies. Read only: you cannot change anything. Report each',
  'problem with the file and line, the evidence you read, its impact and',
  'the fix. Mark a finding confirmed only when the code you read shows',
  'it; otherwise it is suspected. Cite only advisory IDs that appear in',
  'the audit output below; never one from memory.',
].join(' ');

function contextOf(audits: Audit[]): string {
  return audits
    .map(
      (audit) =>
        `## ${audit.argv.join(' ')} (${audit.status})\n\n`
        + audit.output.slice(0, 20_000),
    )
    .join('\n\n');
}

function blocked(ctx: Ctx, model: string | undefined): string | undefined {
  if (!model) {
    return 'no advise model: igor model advise <openrouter/model>';
  }
  return (
    routingProblem(piModelsConfig(ctx.env.piAgentDir), model)
    ?? keyProblem({
      curl: ctx.env.curlBin,
      pi: ctx.env.piBin,
    })
  );
}

type Said = {
  isOk: boolean;
  text: string;
};

function counted(advice: Advice, status: string): number {
  return advice.findings.filter((found) => found.status === status).length;
}

function runAdvisor(
  ctx: Ctx,
  project: Project,
  model: string,
  audits: Audit[],
  logPath: string,
): Promise<RunResult> {
  return piEngine({
    model,
    piBin: ctx.env.piBin,
  }).run({
    brief,
    logPath,
    tools,
    allowHosts: [],
    context: contextOf(audits),
    cwd: project.path,
    maxTurns: 60,
    schema: schemaFor('advice') ?? {},
    step: 'advise',
    timeoutMs: 30 * 60_000,
  });
}

async function advised(
  ctx: Ctx,
  project: Project,
  model: string,
): Promise<Said> {
  const audits = runAudits(project.path);
  const dir = join(ctx.env.stateDir, 'advice');
  mkdirSync(dir, {
    recursive: true,
  });
  const date = new Date().toISOString().slice(0, 10);
  const logPath = join(dir, `${project.name}-${date}.jsonl`);
  const ran = await runAdvisor(ctx, project, model, audits, logPath);
  const problem =
    ran.result === 'success'
      ? formatProblem('advice', ran.artifact)
      : `${ran.result}: ${ran.reason ?? ''}`;
  if (problem) {
    return {
      isOk: false,
      text: `igor: the advisor stopped: ${problem}`,
    };
  }
  const known = audits.flatMap((audit) => audit.advisories);
  const advice = checkedAdvice(ran.artifact, known);
  const path = join(dir, `${project.name}-${date}.md`);
  writeFileSync(path, adviceReport(project.name, date, audits, advice));
  return {
    isOk: true,
    text: [
      path,
      `${counted(advice, 'confirmed')} confirmed, `
        + `${counted(advice, 'suspected')} suspected, `
        + `${advice.unverified.length} unverified IDs removed`,
    ].join('\n'),
  };
}

export async function advise(ctx: Ctx): Promise<number> {
  const [name, ...rest] = ctx.args;
  const project = ctx.store.projects().find((each) => each.name === name);
  if (!name || rest.length > 0) {
    return usage(ctx, 'advise <project>');
  }
  const model = readModels(ctx.env.configDir).advise;
  const problem = project ? blocked(ctx, model) : `no project named ${name}`;
  if (problem || !project || !model) {
    ctx.io.err(`igor: ${problem}`);
    return 1;
  }
  const said = await advised(ctx, project, model);
  (said.isOk ? ctx.io.out : ctx.io.err)(said.text);
  return said.isOk ? 0 : 1;
}
