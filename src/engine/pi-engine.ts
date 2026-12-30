import { fileURLToPath } from 'node:url';
import type { Engine, RunRequest, RunResult } from './index.ts';
import type { PiSettings } from './pi-extension.ts';
import { settingsEnv } from './pi-extension.ts';
import { classified } from './pi-failure.ts';
import { parsePiStream, submitTool } from './pi-stream.ts';
import { guardRuns } from './runs.ts';
import { runFiles, scratchDir, spawnRun } from './spawn.ts';

type PiOpts = {
  model?: string;
  piBin?: string;
};

export const extensionPath = fileURLToPath(
  new URL('./pi-extension.ts', import.meta.url),
);

export function piArgs(
  brief: string,
  model?: string,
  asked?: string,
  tools?: string[],
): string[] {
  const chosen = asked ?? model;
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
    ...(chosen === undefined
      ? []
      : [
          '--model',
          chosen,
        ]),
    ...(tools === undefined
      ? []
      : [
          '--tools',
          [
            ...tools,
            submitTool,
          ].join(','),
        ]),
  ];
}

export function piSettings(req: RunRequest): PiSettings {
  return {
    fence: {
      allowHosts: req.allowHosts,
      ...(req.dirs === undefined
        ? {}
        : {
            also: req.dirs,
          }),
    },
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
    model: opts.model,
    name: 'pi',
    run: async (req): Promise<RunResult> => {
      guardRuns();
      using scratch = scratchDir();
      const files = runFiles(scratch.path, req.brief, piSettings(req));
      const ran = await spawnRun(req, {
        argv: [
          opts.piBin ?? 'pi',
          ...piArgs(files.brief, opts.model, req.model, req.tools),
        ],
        env: {
          ...process.env,
          [settingsEnv]: files.settings,
        },
        parse: (lines, note) => parsePiStream(lines, note, req.maxTurns),
      });
      return classified(ran, req.model ?? opts.model);
    },
  };
}
