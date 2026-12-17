import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Forge } from '../forge/index.ts';
import { forgeNames, forges } from '../forge/index.ts';
import { gitOutput } from '../git/index.ts';
import type {
  Command,
  GateChoice,
  Gates,
  PackageManager,
} from '../project/index.ts';
import {
  checkForge,
  gateChoices,
  initProject,
  isGateRole,
  lockfiles,
  packageManagerOf,
  packageManagers,
  requireOrigin,
  scriptsOf,
} from '../project/index.ts';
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

function sourceOf(repo: string, manager: PackageManager): string {
  return (
    Object.keys(lockfiles).find(
      (file) => lockfiles[file] === manager && existsSync(join(repo, file)),
    ) ?? 'package.json'
  );
}

async function chooseManager(
  deps: RegisterDeps,
  repo: string,
): Promise<PackageManager | undefined> {
  if (!existsSync(join(repo, 'package.json'))) {
    return undefined;
  }
  const found = packageManagerOf(repo);
  const index = await pick(
    deps,
    found
      ? `Package manager (from ${sourceOf(repo, found)})`
      : 'Package manager',
    [
      ...packageManagers,
    ],
    found && packageManagers.indexOf(found),
  );
  return packageManagers[index];
}

async function chooseGate(
  deps: RegisterDeps,
  name: string,
  title: string,
  choices: GateChoice[],
): Promise<Command[]> {
  const options = [
    ...choices.map(
      (choice) => `${choice.cmd.join(' ')} (script: ${choice.script})`,
    ),
    'Custom…',
    'None',
  ];
  const index = await pick(
    deps,
    title,
    options,
    choices.length > 0 ? 0 : options.length - 1,
  );
  const cmd =
    index === choices.length
      ? (await answer(deps, 'Command: ')).split(' ').filter(Boolean)
      : (choices[index]?.cmd ?? []);
  return cmd.length > 0
    ? [
        {
          cmd,
          name,
        },
      ]
    : [];
}

async function chooseGates(
  deps: RegisterDeps,
  repo: string,
): Promise<Command[]> {
  const manager = await chooseManager(deps, repo);
  const choices = manager
    ? gateChoices(scriptsOf(repo), manager)
    : {
        lint: [],
        tests: [],
        types: [],
      };
  return [
    ...(await chooseGate(deps, 'tests', 'Tests', choices.tests)),
    ...(await chooseGate(deps, 'lint', 'Lint', choices.lint)),
    ...(await chooseGate(deps, 'types', 'Types', choices.types)),
  ];
}

function asGates(commands: Command[]): Gates {
  const gates: Gates = {};
  for (const command of commands) {
    if (isGateRole(command.name)) {
      gates[command.name] = command.cmd.join(' ');
    }
  }
  return gates;
}

async function register(deps: RegisterDeps, repo: string): Promise<void> {
  const hasConfig = existsSync(join(repo, '.igor', 'config.json'));
  const forge = hasConfig ? undefined : await chooseForge(deps, repo);
  const gates = hasConfig ? {} : asGates(await chooseGates(deps, repo));
  const project = initProject(deps.store, repo, gates, forge);
  const written = hasConfig
    ? ''
    : '; .igor/config.json and AGENTS.md are written but not committed';
  deps.out(`registered ${project.name} (${project.path})${written}`);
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
