import { fileURLToPath } from 'node:url';
import { IgorError } from '../errors/index.ts';
import type { Permissions } from '../machine/index.ts';
import type { Engine, RunRequest, RunResult } from './index.ts';
import type { PiSettings } from './pi-extension.ts';
import { settingsEnv } from './pi-extension.ts';
import { parsePiStream } from './pi-stream.ts';
import { guardRuns } from './runs.ts';
import { runFiles, scratchDir, spawnRun } from './spawn.ts';

type PiOpts = {
  permissions: Permissions;
  model?: string;
  piBin?: string;
};

export const extensionPath = fileURLToPath(
  new URL('./pi-extension.ts', import.meta.url),
);

export function piArgs(brief: string, model?: string): string[] {
  return [
    '--mode',
    'json',
    '-p',
    '--no-session',
    '-ne',
    '--no-mcp',
    '-nc',
    '-e',
    extensionPath,
    '--append-system-prompt',
    brief,
    ...(model === undefined
      ? []
      : [
          '--model',
          model,
        ]),
  ];
}

export function piSettings(req: RunRequest): PiSettings {
  return {
    maxTurns: req.maxTurns,
    schema: req.schema,
    ...(req.cut === undefined
      ? {}
      : {
          cut: req.cut.command,
        }),
  };
}

export function piEngine(opts: PiOpts): Engine {
  return {
    run: async (req): Promise<RunResult> => {
      if (opts.permissions !== 'dangerous') {
        throw new IgorError(
          'engine',
          'pi has no sandbox yet, so it runs only with dangerous permissions',
        );
      }
      guardRuns();
      using scratch = scratchDir();
      const files = runFiles(scratch.path, req.brief, piSettings(req));
      return await spawnRun(req, {
        argv: [
          opts.piBin ?? 'pi',
          ...piArgs(files.brief, opts.model),
        ],
        env: {
          ...process.env,
          [settingsEnv]: files.settings,
        },
        parse: (lines, note) => parsePiStream(lines, note, req.maxTurns),
      });
    },
  };
}
