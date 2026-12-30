import {
  checkMode,
  checkRules,
  modes,
  readMode,
  readRules,
  writeMode,
  writeRules,
} from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { refuse, usage } from './ctx.ts';

type Setting<T extends string> = {
  check: (value: unknown) => T;
  choices: T[];
  name: string;
  read: (configDir: string) => T;
  write: (configDir: string, value: T) => void;
  allow?: (ctx: Ctx, value: T) => string | undefined;
};

function settingCommand<T extends string>(
  setting: Setting<T>,
): (ctx: Ctx) => number {
  return (ctx) => {
    const [value, ...rest] = ctx.args;
    if (rest.length > 0) {
      return usage(ctx, `${setting.name} [${setting.choices.join(' | ')}]`);
    }
    if (value === undefined) {
      ctx.io.out(setting.read(ctx.env.configDir));
      return 0;
    }
    const chosen = setting.check(value);
    const refused = setting.allow?.(ctx, chosen);
    if (refused !== undefined) {
      refuse(refused);
    }
    setting.write(ctx.env.configDir, chosen);
    ctx.io.out(`${setting.name}: ${value}`);
    return 0;
  };
}

export const rules = settingCommand({
  check: checkRules,
  choices: [
    'repo',
    'local',
  ],
  name: 'rules',
  read: readRules,
  write: writeRules,
});

export const mode = settingCommand({
  allow: (ctx, value) =>
    value === 'server' && (ctx.env.platform ?? process.platform) === 'darwin'
      ? 'server mode runs Igor under systemd, which macOS does not have; '
        + 'a Mac runs Igor in personal mode'
      : undefined,
  check: checkMode,
  choices: modes,
  name: 'mode',
  read: readMode,
  write: writeMode,
});
