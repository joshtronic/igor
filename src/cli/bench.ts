import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Score } from '../bench/index.ts';
import { benchTable, isOutcome, mineTasks, runTask } from '../bench/index.ts';
import { briefs } from '../briefs/index.ts';
import { fetchBase, gitOutput } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { localRules, readConfig } from '../project/index.ts';
import type { Project } from '../store/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';
import { engineOf } from './work.ts';

const benchUsage = 'bench [mine | run [--model <provider/model>]]';

const taskCount = 10;

function projectHere(ctx: Ctx): Project {
  const repo = gitOutput(ctx.env.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  const project = ctx.store.projects().find((p) => p.path === repo);
  return project ?? refuse(`${ctx.env.cwd} is not registered with Igor`);
}

function benchDir(ctx: Ctx, project: Project): string {
  const dir = join(ctx.env.stateDir, 'bench', project.name);
  mkdirSync(dir, {
    recursive: true,
  });
  return dir;
}

function mainOf(ctx: Ctx, project: Project): string {
  const main = readConfig(project.path, ctx.env.configDir).defaultBranch;
  fetchBase(project.path, main);
  return (
    gitOutput(project.path, [
      'rev-parse',
      `origin/${main}`,
    ])?.trim() ?? 'HEAD'
  );
}

function mine(ctx: Ctx, project: Project): number {
  const ref = mainOf(ctx, project);
  const tasks = mineTasks(project.path, taskCount, ref);
  const pin = {
    ref,
  };
  writeFileSync(
    join(benchDir(ctx, project), 'tasks.json'),
    JSON.stringify(pin),
  );
  const numbers = tasks.map((task) => `#${task.number}`).join(', ');
  ctx.io.out(
    `${tasks.length} task${tasks.length === 1 ? '' : 's'}: ${numbers}`,
  );
  return 0;
}

function pinned(ctx: Ctx, project: Project): ReturnType<typeof mineTasks> {
  const file = join(benchDir(ctx, project), 'tasks.json');
  const pin = existsSync(file)
    ? parseJson(readFileSync(file, 'utf8'), file)
    : {};
  const ref =
    isRecord(pin) && typeof pin.ref === 'string'
      ? pin.ref
      : mainOf(ctx, project);
  return mineTasks(project.path, taskCount, ref);
}

async function run(
  ctx: Ctx,
  project: Project,
  model: string | undefined,
): Promise<number> {
  const cfg = readConfig(project.path, ctx.env.configDir);
  const dir = benchDir(ctx, project);
  const deps = {
    allowHosts: cfg.allowHosts,
    brief: `${briefs().build ?? ''}${localRules(cfg.rulesFile)}`,
    engine: engineOf(ctx, model),
    gates: cfg.gates,
    label: model === undefined ? 'pi' : `pi ${model}`,
    logDir: join(dir, 'logs'),
    repo: project.path,
  };
  for (const task of pinned(ctx, project)) {
    const score = await runTask(deps, task);
    appendFileSync(join(dir, 'scores.jsonl'), `${JSON.stringify(score)}\n`);
    const mark = score.passed ? '✅' : '❌';
    const minutes = (score.seconds / 60).toFixed(1);
    ctx.io.out(`#${task.number} ${mark} ${score.result} in ${minutes} min`);
  }
  return 0;
}

function scoreOf(value: unknown): Score[] {
  if (
    !isRecord(value)
    || typeof value.at !== 'string'
    || typeof value.label !== 'string'
    || typeof value.number !== 'number'
    || typeof value.passed !== 'boolean'
    || !isOutcome(value.result)
    || typeof value.seconds !== 'number'
    || typeof value.tokens !== 'number'
  ) {
    return [];
  }
  return [
    {
      at: value.at,
      label: value.label,
      number: value.number,
      passed: value.passed,
      result: value.result,
      seconds: value.seconds,
      tokens: value.tokens,
    },
  ];
}

function table(ctx: Ctx, project: Project): number {
  const file = join(benchDir(ctx, project), 'scores.jsonl');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  const scores = lines
    .filter(Boolean)
    .flatMap((line) => scoreOf(parseJson(line, file)));
  for (const line of scores.length === 0
    ? [
        'no bench runs yet; run igor bench run',
      ]
    : benchTable(scores)) {
    ctx.io.out(line);
  }
  return 0;
}

export async function bench(ctx: Ctx): Promise<number> {
  const [sub, ...rest] = ctx.args;
  const [flag, model, ...extra] = rest;
  const isModel = flag === '--model' && model && extra.length === 0;
  if (sub === 'run' && (rest.length === 0 || isModel)) {
    return await run(ctx, projectHere(ctx), model);
  }
  if (rest.length > 0 || !(sub === undefined || sub === 'mine')) {
    return usage(ctx, benchUsage);
  }
  const project = projectHere(ctx);
  return sub === 'mine' ? mine(ctx, project) : table(ctx, project);
}
