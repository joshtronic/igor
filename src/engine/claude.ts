import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { Permissions } from '../machine/index.ts';
import type { Engine, RunRequest, RunResult } from './index.ts';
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

function runFiles(
  req: RunRequest,
  dir: string,
  permissions: Permissions,
): {
  brief: string;
  settings: string;
} {
  const files = {
    brief: join(dir, 'brief.md'),
    settings: join(dir, 'settings.json'),
  };
  writeFileSync(files.brief, req.brief);
  writeFileSync(
    files.settings,
    JSON.stringify(engineSettings(req, permissions)),
  );
  return files;
}

function finished(out: string, err: string, log: string): RunResult {
  const parsed = parseStream(out.split('\n'), (note) =>
    appendFileSync(log, `${note}\n`),
  );
  if (parsed.result !== 'crash') {
    return {
      ...parsed,
      log,
    };
  }
  return {
    ...parsed,
    log,
    reason: [
      parsed.reason,
      err.trim(),
    ]
      .filter(Boolean)
      .join(': '),
  };
}

const live = new Set<number>();

let isGuarded = false;

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    const isGone =
      error instanceof Error && 'code' in error && error.code === 'ESRCH';
    if (!isGone) {
      throw error;
    }
  }
}

export function killRuns(): void {
  for (const pid of live) {
    killGroup(pid);
  }
  live.clear();
}

export function leave(signal: NodeJS.Signals): void {
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

function guardRuns(): void {
  if (!isGuarded) {
    isGuarded = true;
    process.on('exit', killRuns);
    process.on('SIGINT', leave);
    process.on('SIGTERM', leave);
  }
}

async function spawnRun(
  opts: EngineOpts,
  req: RunRequest,
  token: string,
  dir: string,
): Promise<RunResult> {
  const child = Bun.spawn(
    [
      opts.claudeBin ?? 'claude',
      ...claudeArgs(req, runFiles(req, dir, opts.permissions)),
    ],
    {
      cwd: req.cwd,
      detached: true,
      env: childEnv(token),
      stderr: 'pipe',
      stdin: new Blob([
        req.context,
      ]),
      stdout: 'pipe',
    },
  );
  live.add(child.pid);
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    killGroup(child.pid);
  }, req.timeoutMs);
  const out = await new Response(child.stdout).text();
  const err = await new Response(child.stderr).text();
  await child.exited;
  live.delete(child.pid);
  clearTimeout(timer);
  appendFileSync(req.logPath, out);
  return isLate
    ? {
        log: req.logPath,
        reason: `no result within ${req.timeoutMs}ms`,
        result: 'timeout',
      }
    : finished(out, err, req.logPath);
}

function scratchDir(): Disposable & {
  path: string;
} {
  const path = mkdtempSync(join(tmpdir(), 'igor-run-'));
  return {
    path,
    [Symbol.dispose]: (): void =>
      rmSync(path, {
        force: true,
        recursive: true,
      }),
  };
}

export function claudeEngine(opts: EngineOpts): Engine {
  return {
    run: async (req): Promise<RunResult> => {
      const token = readToken(opts.tokenFile);
      guardRuns();
      using scratch = scratchDir();
      return await spawnRun(opts, req, token, scratch.path);
    },
  };
}
