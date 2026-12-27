import {
  checkEngine,
  checkPermissions,
  checkRules,
  readEngine,
  readPermissions,
  readRules,
  writeEngine,
  writePermissions,
  writeRules,
} from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';

type Setting<T extends string> = {
  check: (value: unknown) => T;
  choices: T[];
  name: string;
  read: (configDir: string) => T;
  write: (configDir: string, value: T) => void;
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
    setting.write(ctx.env.configDir, setting.check(value));
    ctx.io.out(`${setting.name}: ${value}`);
    return 0;
  };
}

export const permissions = settingCommand({
  check: checkPermissions,
  choices: [
    'auto',
    'dangerous',
  ],
  name: 'permissions',
  read: readPermissions,
  write: writePermissions,
});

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

export const engine = settingCommand({
  check: checkEngine,
  choices: [
    'claude',
    'pi',
  ],
  name: 'engine',
  read: readEngine,
  write: writeEngine,
});
