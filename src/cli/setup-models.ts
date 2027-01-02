import type { Role } from '../machine/index.ts';
import { readModels, roles, writeModel } from '../machine/index.ts';
import type { Ask, Ctx } from './ctx.ts';
import { refuse } from './ctx.ts';
import type { Probe } from './doctor.ts';
import { modelFix } from './doctor.ts';
import { openRouterFindings } from './doctor-openrouter.ts';
import { isSignedIn, knownModels } from './pi-models.ts';

export type ModelProbe = Pick<Probe, 'keyProblem' | 'piModels' | 'run'>;

async function chosen(
  ctx: Ctx,
  ask: Ask,
  role: Role,
  known: string[],
): Promise<void> {
  const now = readModels(ctx.env.configDir)[role] ?? 'pi default';
  while (true) {
    const typed = (await ask(`${role} model [${now}]: `))?.trim();
    if (typed === undefined) {
      refuse('setup stopped');
    }
    if (typed === '' || known.includes(typed)) {
      if (typed !== '') {
        writeModel(ctx.env.configDir, role, typed);
      }
      return;
    }
    ctx.io.out(
      `pi doesn't know ${typed}; pi --list-models lists the ones it does`,
    );
  }
}

function signIns(probe: ModelProbe, models: string[]): void {
  const out = [
    ...new Set(models),
  ].filter((model) => !isSignedIn(probe.run, model));
  if (out.length > 0) {
    refuse(
      out.map((m) => `pi auth login ${m.split('/')[0]} --no-browser`).join('; ')
        + ', then run igor setup again',
    );
  }
}

export async function setupModels(
  ctx: Ctx,
  ask: Ask,
  probe: ModelProbe,
): Promise<void> {
  const known =
    knownModels(probe.run) ?? refuse(`${modelFix}, then run igor setup again`);
  for (const role of roles) {
    await chosen(ctx, ask, role, known);
  }
  const models = readModels(ctx.env.configDir);
  signIns(probe, Object.values(models));
  const short = openRouterFindings(probe, models).filter((f) => !f.isOk);
  if (short.length > 0) {
    refuse(
      `${short.map((f) => `${f.name}: ${f.fix}`).join('; ')}; `
        + 'then run igor setup again',
    );
  }
}
