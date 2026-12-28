import { readFileSync, statSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import type { Permissions } from '../machine/index.ts';
import type { Engine, RunRequest, RunResult } from './index.ts';
import { guardRuns } from './runs.ts';
import { runFiles, scratchDir, spawnRun } from './spawn.ts';
import { parseStream } from './stream.ts';

type Settings = {
  autoMemoryEnabled: boolean;
  permissions: {
    blockWritesOutsideWorkingDirectories: boolean;
    defaultMode: string;
  };
  sandbox: Record<string, unknown>;
  hooks?: Record<string, unknown>;
};

type EngineOpts = {
  permissions: Permissions;
  tokenFile: string;
  claudeBin?: string;
};

const edits = 'Edit|Write|MultiEdit|NotebookEdit';

const cutTimeoutSeconds = 900;

function hookOn(matcher: string, command: string, timeout?: number): unknown {
  return {
    matcher,
    hooks: [
      {
        command,
        type: 'command',
        ...(timeout === undefined
          ? {}
          : {
              timeout,
            }),
      },
    ],
  };
}

function cutHooks(req: RunRequest): Pick<Settings, 'hooks'> {
  const command = req.cut?.command;
  return command === undefined
    ? {}
    : {
        hooks: {
          PostToolUse: [
            hookOn(edits, `${command} warn`),
          ],
          PreToolUse: [
            hookOn(edits, `${command} edit`),
            hookOn('Bash', `${command} bash`, cutTimeoutSeconds),
          ],
        },
      };
}

export function claudeArgs(
  req: RunRequest,
  files: {
    brief: string;
    settings: string;
  },
): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    JSON.stringify(req.schema),
    '--settings',
    files.settings,
    '--append-system-prompt-file',
    files.brief,
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--max-turns',
    String(req.maxTurns),
    ...(req.dirs ?? []).flatMap((dir) => [
      '--add-dir',
      dir,
    ]),
    ...(req.model === undefined
      ? []
      : [
          '--model',
          req.model,
        ]),
  ];
}

const defaultModes: Record<Permissions, string> = {
  auto: 'acceptEdits',
  dangerous: 'bypassPermissions',
};

export function engineSettings(
  req: RunRequest,
  permissions: Permissions,
): Settings {
  return {
    ...cutHooks(req),
    autoMemoryEnabled: false,
    permissions: {
      blockWritesOutsideWorkingDirectories: true,
      defaultMode: defaultModes[permissions],
    },
    sandbox: {
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: true,
      enabled: true,
      failIfUnavailable: true,
      filesystem: {
        allowWrite: [
          `//${req.cwd}`,
        ],
      },
      network: {
        allowedDomains: req.allowHosts,
      },
    },
  };
}

function readToken(file: string): string {
  if ((statSync(file).mode & 0o777) !== 0o600) {
    throw new IgorError('engine', `${file} must be mode 600`);
  }
  return readFileSync(file, 'utf8').trim();
}

function childEnv(token: string): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k !== 'ANTHROPIC_API_KEY'),
  );
  return {
    ...env,
    CLAUDE_CODE_OAUTH_TOKEN: token,
  };
}

export function claudeEngine(opts: EngineOpts): Engine {
  return {
    name: 'claude',
    run: async (req): Promise<RunResult> => {
      const token = readToken(opts.tokenFile);
      guardRuns();
      using scratch = scratchDir();
      return await spawnRun(req, {
        argv: [
          opts.claudeBin ?? 'claude',
          ...claudeArgs(
            req,
            runFiles(
              scratch.path,
              req.brief,
              engineSettings(req, opts.permissions),
            ),
          ),
        ],
        env: childEnv(token),
        parse: parseStream,
      });
    },
  };
}
