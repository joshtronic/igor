import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Named } from '../git/index.ts';
import {
  appRepos,
  cloneRepo,
  gitOutput,
  namedRepo,
  originKey,
} from '../git/index.ts';
import { readGithubApp } from '../machine/index.ts';
import type { Project } from '../store/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';
import type { RegisterDeps } from './register.ts';
import { originAt, pick, register } from './register.ts';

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

function cloned(ctx: Ctx, named: Named): string {
  const dest = join(ctx.env.reposDir ?? '', named.owner, named.name);
  if (existsSync(dest)) {
    refuse(`${dest} is there already; igor init ${dest} registers it`);
  }
  ctx.io.out(`Cloning ${named.owner}/${named.name} into ${dest}…`);
  const failed = cloneRepo(named, dest, ctx.env.githubUrl);
  if (failed !== undefined) {
    refuse(`could not clone ${named.owner}/${named.name}: ${failed}`);
  }
  return dest;
}

function dropClone(deps: RegisterDeps, repo: string): void {
  rmSync(repo, {
    force: true,
    recursive: true,
  });
  deps.out(`removed the clone at ${repo}`);
}

async function registered(
  deps: RegisterDeps,
  repo: string,
  isClone: boolean,
): Promise<Project | undefined> {
  if (!isClone) {
    return await register(deps, repo);
  }
  try {
    const project = await register(deps, repo, 'github');
    if (!project) {
      dropClone(deps, repo);
    }
    return project;
  } catch (error) {
    dropClone(deps, repo);
    throw error;
  }
}

function topOf(path: string): string | undefined {
  return gitOutput(path, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
}

async function picked(ctx: Ctx, deps: RegisterDeps): Promise<Named> {
  const app =
    readGithubApp(ctx.env.configDir)
    ?? refuse(
      `not a git repository: ${ctx.env.cwd}; `
        + 'igor init owner/repo clones one',
    );
  const taken = ctx.store.projects().map((p) => originAt(p.path));
  const free = appRepos({
    ...app,
    curl: ctx.env.curlBin,
  }).filter(
    (name) =>
      !(
        taken.includes(originKey(name))
        || existsSync(join(ctx.env.reposDir ?? '', name))
      ),
  );
  if (free.length === 0) {
    refuse('every repo the GitHub App is installed on is registered');
  }
  const index = await pick(
    deps,
    'Clone and register which repo?',
    free,
    undefined,
  );
  return namedRepo(free[index] ?? '') ?? refuse('GitHub named no repo');
}

async function targetOf(
  ctx: Ctx,
  deps: RegisterDeps,
  given: string | undefined,
): Promise<Named | undefined> {
  const path = given ?? ctx.env.cwd;
  if (given === undefined && topOf(path) === undefined) {
    return await picked(ctx, deps);
  }
  return existsSync(path) ? undefined : namedRepo(path);
}

export async function init(ctx: Ctx): Promise<number> {
  const [given, ...rest] = ctx.args;
  if (rest.length > 0 || given?.startsWith('-')) {
    return usage(ctx, 'init [path | owner/repo]');
  }
  const ask = ctx.io.ask ?? refuse('igor init asks questions in a terminal');
  const deps: RegisterDeps = {
    ask,
    configDir: ctx.env.configDir,
    cwd: ctx.env.cwd,
    out: ctx.io.out,
    piBin: ctx.env.piBin,
    stateDir: ctx.env.stateDir,
    store: ctx.store,
  };
  const path = given ?? ctx.env.cwd;
  const named = await targetOf(ctx, deps, given);
  const repo = named
    ? cloned(ctx, named)
    : topOf(path) || refuse(`not a git repository: ${path}`);
  deps.cwd = repo;
  const project = await registered(deps, repo, named !== undefined);
  if (!project) {
    return 1;
  }
  await group(deps, project);
  return 0;
}
