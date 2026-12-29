import { igorVersion } from '../machine/index.ts';
import type { Command } from './ctx.ts';

function version(ctx: Parameters<Command>[0]): number {
  ctx.io.out(`igor ${igorVersion()}`);
  return 0;
}

export const versionCommands: Record<string, Command> = {
  version,
  '--version': version,
};
