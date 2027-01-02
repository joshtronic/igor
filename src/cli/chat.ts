import { join } from 'node:path';
import { settingsEnv } from '../engine/index.ts';
import { configDirOf } from '../machine/index.ts';
import { interactivePi, plansEnv } from '../session/index.ts';

export async function chat(arg?: string): Promise<number> {
  if (arg !== undefined) {
    console.error('usage: igor chat');
    return 2;
  }
  const piBin = Bun.which(process.env.IGOR_PI_BIN ?? 'pi');
  if (!piBin) {
    console.error(
      'Install Pi with npm install -g @earendil-works/pi-coding-agent',
    );
    return 1;
  }
  return await interactivePi(
    {
      piBin,
      configDir: configDirOf(),
    },
    process.cwd(),
    [
      '--no-tools',
      '--no-session',
      '--no-approve',
      '--no-extensions',
      '--no-mcp',
      '--no-skills',
      '--no-prompt-templates',
      '--no-themes',
      '--no-context-files',
      '--append-system-prompt',
      join(import.meta.dir, '../../skills/plan/SKILL.md'),
    ],
    {
      ...process.env,
      [plansEnv]: undefined,
      [settingsEnv]: undefined,
    },
  );
}
