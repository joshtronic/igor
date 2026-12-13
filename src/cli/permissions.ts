import {
  checkPermissions,
  readPermissions,
  writePermissions,
} from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

export function permissions(ctx: Ctx): number {
  const [mode, ...rest] = ctx.args;
  if (rest.length > 0) {
    return usage(ctx, 'permissions [auto | dangerous]');
  }
  if (mode === undefined) {
    ctx.io.out(readPermissions(ctx.env.configDir));
    return 0;
  }
  writePermissions(ctx.env.configDir, checkPermissions(mode));
  ctx.io.out(`permissions: ${mode}`);
  return 0;
}
