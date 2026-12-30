import { gitOutput } from '../git/index.ts';
import type { Project } from '../store/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';
import type { RegisterDeps } from './register.ts';
import { pick, register } from './register.ts';

function isGrouped(deps: RegisterDeps, project: Project): boolean {
  return (
    project.leadId !== undefined
    || deps.store.projects().some((p) => p.leadId === project.id)
  );
}

async function group(deps: RegisterDeps, project: Project): Promise<void> {
  const others = deps.store
    .projects()
    .filter((p) => p.id !== project.id && p.leadId === undefined);
  if (others.length === 0 || isGrouped(deps, project)) {
    return;
  }
  const index = await pick(
    deps,
    'Group it with a project whose changes it shares',
    [
      'no group',
      ...others.map((p) => p.name),
    ],
    0,
  );
  const lead = others[index - 1];
  if (lead) {
    deps.store.joinGroup(project.id, lead.id);
    deps.out(`${project.name} is grouped with ${lead.name}`);
  }
}

export async function init(ctx: Ctx): Promise<number> {
  const [path = ctx.env.cwd, ...rest] = ctx.args;
  if (rest.length > 0 || path.startsWith('-')) {
    return usage(ctx, 'init [path]');
  }
  const ask = ctx.io.ask ?? refuse('igor init asks questions in a terminal');
  const repo =
    gitOutput(path, [
      'rev-parse',
      '--show-toplevel',
    ])?.trim() || refuse(`not a git repository: ${path}`);
  const deps: RegisterDeps = {
    ask,
    configDir: ctx.env.configDir,
    cwd: repo,
    out: ctx.io.out,
    piBin: ctx.env.piBin,
    stateDir: ctx.env.stateDir,
    store: ctx.store,
  };
  const project = await register(deps, repo);
  if (!project) {
    return 1;
  }
  await group(deps, project);
  return 0;
}
