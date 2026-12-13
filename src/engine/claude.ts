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

export function engineSettings(req: RunRequest): Settings {
  return {
    ...cutHooks(req),
    autoMemoryEnabled: false,
    permissions: {
      blockWritesOutsideWorkingDirectories: true,
      defaultMode: 'acceptEdits',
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
): {
  brief: string;
  settings: string;
} {
  const files = {
    brief: join(dir, 'brief.md'),
    settings: join(dir, 'settings.json'),
  };
  writeFileSync(files.brief, req.brief);
  writeFileSync(files.settings, JSON.stringify(engineSettings(req)));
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

async function logged(
  stream: ReadableStream<Uint8Array>,
  path: string,
): Promise<string> {
  const decoder = new TextDecoder();
  let out = '';
  for await (const chunk of stream) {
    appendFileSync(path, chunk);
    out += decoder.decode(chunk, {
      stream: true,
    });
  }
  return out + decoder.decode();
}

async function spawnRun(
  bin: string,
  req: RunRequest,
  token: string,
  dir: string,
): Promise<RunResult> {
  const child = Bun.spawn(
    [
      bin,
      ...claudeArgs(req, runFiles(req, dir)),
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
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    process.kill(-child.pid, 'SIGKILL');
  }, req.timeoutMs);
  const out = await logged(child.stdout, req.logPath);
  const err = await new Response(child.stderr).text();
  await child.exited;
  clearTimeout(timer);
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

export function claudeEngine(opts: {
  tokenFile: string;
  claudeBin?: string;
}): Engine {
  return {
    run: async (req): Promise<RunResult> => {
      const token = readToken(opts.tokenFile);
      using scratch = scratchDir();
      return await spawnRun(
        opts.claudeBin ?? 'claude',
        req,
        token,
        scratch.path,
      );
    },
  };
}
