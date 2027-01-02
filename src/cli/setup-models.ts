import type { Role } from '../machine/index.ts';
import { readModels, roles, writeModel } from '../machine/index.ts';
import type { Ask, Ctx } from './ctx.ts';
import { refuse } from './ctx.ts';
import type { Probe } from './doctor.ts';
import { modelFix } from './doctor.ts';
import { openRouterFindings } from './doctor-openrouter.ts';
import { isSignedIn, knownModels } from './pi-models.ts';

export type ModelProbe = Pick<Probe, 'keyProblem' | 'piModels' | 'run'>;

const guidance: Record<Role, string> = {
  advise: 'OpenRouter model; Igor checks its data routing',
  build: 'coding model; balance capability and spend',
  review: 'independent model or provider from the build',
  session: 'strong reasoning model for discussion',
};

function providerStatus(run: ModelProbe['run'], models: string[]): string {
  const providers = new Map<string, string>();
  for (const model of models) {
    const [provider] = model.split('/');
    if (provider && !providers.has(provider)) {
      providers.set(provider, model);
    }
  }
  const status = [
    ...providers,
  ].map(
    ([provider, model]) =>
      `${provider} ${isSignedIn(run, model) ? 'signed in' : 'needs login'}`,
  );
  return `Pi providers: ${status.join(', ') || 'none found'}`;
}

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
  ctx.io.out(providerStatus(probe.run, known));
  for (const role of roles) {
    ctx.io.out(`  ${role}: ${guidance[role]}`);
  }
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
