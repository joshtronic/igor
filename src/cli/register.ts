import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { forgeNames, forges } from '../forge/index.ts';
import { gitOutput, originKey } from '../git/index.ts';
import { onboard } from '../onboard/index.ts';
import type { Gates } from '../project/index.ts';
import {
  checkForge,
  chosenGates,
  homeOf,
  initProject,
  requireOrigin,
  verifiedLines,
  verifyGates,
} from '../project/index.ts';
import type { Project, Store } from '../store/index.ts';
import { refuse } from './ctx.ts';

export type Ask = (question: string) => Promise<string | undefined>;

export type RegisterDeps = {
  ask: Ask;
  configDir: string;
  cwd: string;
  out: (line: string) => void;
  stateDir: string;
  store: Store;
  piBin?: string;
};

async function answer(deps: RegisterDeps, question: string): Promise<string> {
  const said = await deps.ask(question);
  return said === undefined ? refuse('registering cancelled') : said.trim();
}

export async function pick(
  deps: RegisterDeps,
  title: string,
  options: string[],
  marked: number | undefined,
): Promise<number> {
  deps.out(title);
  for (const [index, label] of options.entries()) {
    deps.out(`  ${index + 1}) ${label}${index === marked ? ' ←' : ''}`);
  }
  const question = marked === undefined ? 'Pick: ' : `Pick [${marked + 1}]: `;
  let chosen: number | undefined;
  while (chosen === undefined) {
    const said = await answer(deps, question);
    const index = said === '' ? marked : Number(said) - 1;
    chosen =
      index !== undefined && index >= 0 && index < options.length
        ? index
        : undefined;
  }
  return chosen;
}

async function chooseForge(deps: RegisterDeps, repo: string): Promise<Forge> {
  const origin = requireOrigin(repo);
  const index = await pick(
    deps,
    `Forge (from origin: ${origin.host})`,
    forges.map((forge) =>
      forge === 'github'
        ? forgeNames[forge]
        : `${forgeNames[forge]} (not supported yet)`,
    ),
    origin.forge && forges.indexOf(origin.forge),
  );
  return checkForge(forges[index] ?? 'github');
}

function noteOf(repo: string, configDir: string): string {
  const { agentsDir } = homeOf(repo, configDir);
  return `; its rules are kept on this machine in ${agentsDir}`;
}

function hasGoodGates(deps: RegisterDeps, repo: string, gates: Gates): boolean {
  const verified =
    Object.keys(gates).length > 0
      ? verifyGates(repo, gates, deps.stateDir)
      : [];
  if (verified.every((one) => one.ok)) {
    return true;
  }
  deps.out(verifiedLines(verified).join('\n'));
  deps.out('fix the gates above; nothing was registered');
  return false;
}

export function originAt(repo: string): string {
  return originKey(
    gitOutput(repo, [
      'remote',
      'get-url',
      'origin',
    ]) ?? '',
  );
}

function refuseTwice(deps: RegisterDeps, repo: string): void {
  const origin = originAt(repo);
  const twin = deps.store
    .projects()
    .find((p) => p.path !== repo && originAt(p.path) === origin);
  if (origin !== '' && twin) {
    refuse(`${twin.name} (${twin.path}) is this repo; it is registered`);
  }
}

export async function register(
  deps: RegisterDeps,
  repo: string,
  named?: Forge,
): Promise<Project | undefined> {
  refuseTwice(deps, repo);
  const home = homeOf(repo, deps.configDir);
  const hasConfig = existsSync(home.configFile);
  const forge = hasConfig || named ? named : await chooseForge(deps, repo);
  const seeded = hasConfig ? {} : chosenGates(home, repo, {});
  if (!hasGoodGates(deps, repo, seeded)) {
    return undefined;
  }
  const gates =
    hasConfig || Object.keys(seeded).length > 0
      ? {}
      : await onboard(deps, repo);
  if (gates === undefined) {
    deps.out('nothing was registered');
    return undefined;
  }
  if (!(hasConfig || chosenGates(home, repo, gates).tests)) {
    deps.out(
      'these gates run no tests, and Igor needs a tests gate to show '
        + 'a change works; nothing was registered',
    );
    return undefined;
  }
  const project = initProject(deps.store, repo, gates, forge, {
    configDir: deps.configDir,
  });
  const note = hasConfig ? '' : noteOf(repo, deps.configDir);
  deps.out(`registered ${project.name} (${project.path})${note}`);
  return project;
}

export async function offerRegister(deps: RegisterDeps): Promise<void> {
  const repo = gitOutput(deps.cwd, [
    'rev-parse',
    '--show-toplevel',
  ])?.trim();
  if (!repo || deps.store.projects().some((p) => p.path === repo)) {
    return;
  }
  const yes = await deps.ask(
    `${basename(repo)} isn't registered with Igor. Register it? [Y/n] `,
  );
  if (yes === undefined || /^n/i.test(yes.trim())) {
    return;
  }
  try {
    await register(deps, repo);
  } catch (error) {
    if (!(error instanceof IgorError)) {
      throw error;
    }
    deps.out(error.message);
  }
}
