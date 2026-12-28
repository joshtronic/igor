import { isRole, readModels, roles, writeModel } from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

const line = `model [${roles.join(' | ')}] [<provider/model> | default]`;

export function model(ctx: Ctx): number {
  const [role, chosen, ...rest] = ctx.args;
  const models = readModels(ctx.env.configDir);
  if (role === undefined) {
    for (const each of roles) {
      ctx.io.out(`${each}: ${models[each] ?? 'default'}`);
    }
    return 0;
  }
  if (!isRole(role) || rest.length > 0) {
    return usage(ctx, line);
  }
  if (chosen === undefined) {
    ctx.io.out(models[role] ?? 'default');
    return 0;
  }
  writeModel(
    ctx.env.configDir,
    role,
    chosen === 'default' ? undefined : chosen,
  );
  ctx.io.out(`${role}: ${chosen}`);
  return 0;
}
