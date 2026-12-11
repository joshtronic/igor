import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { forgeNames, forges } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import { checkForge, initProject, requireOrigin } from '../project/index.ts';
import type { Store } from '../store/index.ts';
import { refuse } from './ctx.ts';

export type Ask = (question: string) => Promise<string | undefined>;

export type RegisterDeps = {
  ask: Ask;
  cwd: string;
  out: (line: string) => void;
  store: Store;
};

async function answer(deps: RegisterDeps, question: string): Promise<string> {
  const said = await deps.ask(question);
  return said === undefined ? refuse('registering cancelled') : said.trim();
}

async function pick(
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

async function register(deps: RegisterDeps, repo: string): Promise<void> {
  const hasConfig = existsSync(join(repo, '.igor', 'config.json'));
  const forge = hasConfig ? undefined : await chooseForge(deps, repo);
  const project = initProject(deps.store, repo, [], forge);
  deps.out(
    `registered ${project.name} (${project.path}); `
      + '.igor/config.json is written but not committed',
  );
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
