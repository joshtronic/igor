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
import { isRecord, parseJson } from '../json/index.ts';
import type { Engine, RunRequest, RunResult } from './index.ts';

type Parsed = Omit<RunResult, 'log'>;

type Settings = {
  autoMemoryEnabled: boolean;
  permissions: {
    blockWritesOutsideWorkingDirectories: boolean;
    defaultMode: string;
  };
  sandbox: Record<string, unknown>;
};

export function claudeArgs(
  req: RunRequest,
  files: {
    prompt: string;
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
    files.prompt,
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

function events(lines: string[]): Record<string, unknown>[] {
  return lines.flatMap((line) => {
    try {
      const e = parseJson(line, 'a stream line');
      return isRecord(e)
        ? [
            e,
          ]
        : [];
    } catch {
      return [];
    }
  });
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function usageOf(result: Record<string, unknown>): Parsed['usage'] {
  const u = isRecord(result.usage) ? result.usage : {};
  return {
    inputTokens: Number(u.input_tokens) || 0,
    outputTokens: Number(u.output_tokens) || 0,
  };
}

function resetOf(all: Record<string, unknown>[]): string | undefined {
  const limit = all
    .filter((e) => e.type === 'rate_limit_event')
    .map((e) => (isRecord(e.rate_limit_info) ? e.rate_limit_info : {}))
    .find((info) => info.status === 'rejected');
  return limit
    ? new Date(Number(limit.resetsAt) * 1000).toISOString()
    : undefined;
}

export function parseStream(lines: string[]): Parsed {
  const all = events(lines);
  const result = all.findLast((e) => e.type === 'result');
  if (!result) {
    return {
      reason: 'no result event',
      result: 'crash',
    };
  }
  const usage = usageOf(result);
  const reason = text(result.result);
  const retryAt = resetOf(all);
  if (retryAt) {
    return {
      reason,
      retryAt,
      usage,
      result: 'usage_limit',
    };
  }
  if (result.terminal_reason === 'max_turns') {
    const errors = Array.isArray(result.errors) ? result.errors : [];
    return {
      usage,
      reason: errors.map(text).join('; '),
      result: 'turn_limit',
    };
  }
  if (result.terminal_reason === 'api_error') {
    return {
      reason,
      usage,
      result: 'api_unavailable',
    };
  }
  if (result.is_error === true) {
    return {
      reason,
      usage,
      result: 'crash',
    };
  }
  return {
    usage,
    artifact: result.structured_output ?? result.result,
    result: 'success',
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
  prompt: string;
  settings: string;
} {
  const files = {
    prompt: join(dir, 'prompt.md'),
    settings: join(dir, 'settings.json'),
  };
  writeFileSync(files.prompt, req.prompt);
  writeFileSync(files.settings, JSON.stringify(engineSettings(req)));
  return files;
}

function finished(out: string, err: string, log: string): RunResult {
  const parsed = parseStream(out.split('\n'));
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
  const out = await new Response(child.stdout).text();
  const err = await new Response(child.stderr).text();
  await child.exited;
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

export function claudeEngine(opts: {
  tokenFile: string;
  claudeBin?: string;
}): Engine {
  return {
    run: async (req): Promise<RunResult> => {
      const token = readToken(opts.tokenFile);
      const dir = mkdtempSync(join(tmpdir(), 'igor-run-'));
      try {
        return await spawnRun(opts.claudeBin ?? 'claude', req, token, dir);
      } finally {
        rmSync(dir, {
          force: true,
          recursive: true,
        });
      }
    },
  };
}
