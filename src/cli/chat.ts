import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { settingsEnv } from '../engine/index.ts';
import { gitOutput } from '../git/index.ts';
import { configDirOf, readModels } from '../machine/index.ts';
import { interactivePi, plansEnv } from '../session/index.ts';
import { stateDir } from './app.ts';
import { chatExtensions } from './chat-extensions.ts';

function history(cwd: string, mode?: string): string[] {
  if (mode === '--temporary') {
    return [
      '--no-session',
    ];
  }
  const stat = statSync(cwd);
  const id = createHash('sha256')
    .update(`${stat.dev}:${stat.ino}:${cwd}`)
    .update('\0')
    .update(readModels(configDirOf()).session ?? '')
    .digest('hex');
  const dir = join(stateDir(), 'chat', id);
  mkdirSync(dir, {
    mode: 0o700,
    recursive: true,
  });
  const flags = [
    '--session-dir',
    dir,
  ];
  if (!mode) {
    flags.push('--continue');
  }
  return flags;
}

function checkout(): string {
  const here = process.cwd();
  const root = gitOutput(here, [
    'rev-parse',
    '--show-toplevel',
  ])?.replace(/\n$/, '');
  return realpathSync(root || here);
}

export async function chat(...args: string[]): Promise<number> {
  const [mode] = args;
  if (
    args.length > 1
    || (mode !== undefined && mode !== '--new' && mode !== '--temporary')
  ) {
    console.error('usage: igor chat [--new | --temporary]');
    return 2;
  }
  const piBin = Bun.which(process.env.IGOR_PI_BIN ?? 'pi');
  if (!piBin) {
    console.error(
      'Install Pi with npm install -g @earendil-works/pi-coding-agent',
    );
    return 1;
  }
  const cwd = checkout();
  return await interactivePi(
    {
      piBin,
      configDir: configDirOf(),
    },
    cwd,
    [
      '--no-tools',
      ...history(cwd, mode),
      '--no-approve',
      '--no-extensions',
      ...chatExtensions(join(import.meta.dir, '../engine')),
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
