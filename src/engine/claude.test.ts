import { afterEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { claudeArgs, claudeEngine, engineSettings } from './claude.ts';
import type { RunRequest } from './index.ts';

const fixtures = join(import.meta.dir, 'fixtures');

function request(over: Partial<RunRequest> = {}): RunRequest {
  const dir = mkdtempSync(join(tmpdir(), 'igor-engine-'));
  return {
    allowHosts: [
      'registry.npmjs.org',
    ],
    brief: 'You answer questions.',
    context: 'What is 2 + 2?',
    cwd: dir,
    logPath: join(dir, 'run.log'),
    maxTurns: 3,
    schema: {
      type: 'object',
    },
    step: 'brainstorm',
    timeoutMs: 5_000,
    ...over,
  };
}

function after(args: string[], flag: string): string | undefined {
  return args[args.indexOf(flag) + 1];
}

const files = {
  brief: '/tmp/brief.md',
  settings: '/tmp/settings.json',
};

test('claudeArgs asks for stream-json under igor-only settings', () => {
  const args = claudeArgs(request(), files);
  for (const flag of [
    '-p',
    '--strict-mcp-config',
    '--disable-slash-commands',
  ]) {
    expect(args).toContain(flag);
  }
  expect(after(args, '--output-format')).toBe('stream-json');
  expect(after(args, '--settings')).toBe(files.settings);
  expect(after(args, '--append-system-prompt-file')).toBe(files.brief);
  expect(after(args, '--setting-sources')).toBe('project');
  expect(after(args, '--max-turns')).toBe('3');
  expect(parseJson(after(args, '--json-schema') ?? '', 'schema')).toEqual({
    type: 'object',
  });
});

test('claudeArgs never carries the brief or the context', () => {
  const context = 'x'.repeat(300 * 1_024);
  const args = claudeArgs(
    request({
      context,
      brief: 'a secret brief',
    }),
    files,
  );
  expect(args.join(' ')).not.toContain('a secret brief');
  expect(args.every((a) => Buffer.byteLength(a) < 4_096)).toBe(true);
});

test('the settings sandbox the run to its worktree and hosts', () => {
  const req = request();
  const settings = engineSettings(req);
  expect(settings.sandbox).toMatchObject({
    allowUnsandboxedCommands: false,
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
  });
  expect(settings.permissions.blockWritesOutsideWorkingDirectories).toBe(true);
  expect(settings.autoMemoryEnabled).toBe(false);
});

const made: string[] = [];

afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
});

function bin(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'igor-bin-'));
  made.push(dir);
  const path = join(dir, 'claude');
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

function token(mode = 0o600): string {
  const path = join(mkdtempSync(join(tmpdir(), 'igor-token-')), 'token');
  writeFileSync(path, 'tok-123\n');
  chmodSync(path, mode);
  return path;
}

test('a run that outlives its timeout is timeout', async () => {
  const started = Date.now();
  const ran = await claudeEngine({
    claudeBin: bin('sleep 5'),
    tokenFile: token(),
  }).run(
    request({
      timeoutMs: 200,
    }),
  );
  expect(ran.result).toBe('timeout');
  expect(Date.now() - started).toBeLessThan(2_000);
});

test('an exit with no result is a crash with its stderr', async () => {
  const ran = await claudeEngine({
    claudeBin: bin('echo boom >&2; exit 1'),
    tokenFile: token(),
  }).run(request());
  expect(ran.result).toBe('crash');
  expect(ran.reason).toContain('boom');
});

test('token by env, context by stdin, the stream in the log', async () => {
  process.env.ANTHROPIC_API_KEY = 'must-not-leak';
  const req = request();
  const seen = join(req.cwd, 'seen');
  const script = [
    `printf '%s|' "$CLAUDE_CODE_OAUTH_TOKEN" > '${seen}'`,
    `printf '%s|' "\${ANTHROPIC_API_KEY:-none}" >> '${seen}'`,
    `cat >> '${seen}'`,
    `cat '${join(fixtures, 'success.jsonl')}'`,
  ].join('\n');
  const ran = await claudeEngine({
    claudeBin: bin(script),
    tokenFile: token(),
  }).run(req);
  expect(readFileSync(seen, 'utf8')).toBe('tok-123|none|What is 2 + 2?');
  expect(ran.result).toBe('success');
  expect(ran.log).toBe(req.logPath);
  expect(readFileSync(req.logPath, 'utf8')).toBe(
    readFileSync(join(fixtures, 'success.jsonl'), 'utf8'),
  );
});

test('the log grows while the run is still going', async () => {
  const req = request();
  const go = join(req.cwd, 'go');
  const running = claudeEngine({
    claudeBin: bin(
      [
        `echo '{"type":"system"}'`,
        `while [ ! -f '${go}' ]; do sleep 0.05; done`,
        `cat '${join(fixtures, 'success.jsonl')}'`,
      ].join('\n'),
    ),
    tokenFile: token(),
  }).run(req);
  let seen = '';
  for (let i = 0; i < 100 && seen === ''; i += 1) {
    await Bun.sleep(20);
    seen = existsSync(req.logPath) ? readFileSync(req.logPath, 'utf8') : '';
  }
  writeFileSync(go, '');
  expect(seen).toBe('{"type":"system"}\n');
  expect((await running).result).toBe('success');
});

test('a token file not mode 600 stops the run before claude', async () => {
  const req = request();
  const marker = join(req.cwd, 'ran');
  const engine = claudeEngine({
    claudeBin: bin(`touch '${marker}'`),
    tokenFile: token(0o644),
  });
  await expect(engine.run(req)).rejects.toThrow('mode 600');
  expect(existsSync(marker)).toBe(false);
});

test('the run log notes each stream line igor could not read', async () => {
  const req = request();
  await claudeEngine({
    claudeBin: bin(
      `echo 'half a line'; cat '${join(fixtures, 'success.jsonl')}'`,
    ),
    tokenFile: token(),
  }).run(req);
  const log = readFileSync(req.logPath, 'utf8');
  expect(log).toStartWith('half a line\n');
  expect(log).toContain('igor: stream line 1 is not JSON');
});

test('the run removes its scratch folder when it is done', async () => {
  const req = request();
  const args = join(req.cwd, 'args');
  await claudeEngine({
    claudeBin: bin(`printf '%s\\n' "$@" > '${args}'`),
    tokenFile: token(),
  }).run(req);
  const settings = after(readFileSync(args, 'utf8').split('\n'), '--settings');
  expect(settings).toContain('igor-run-');
  expect(existsSync(dirname(settings ?? ''))).toBe(false);
});

test('a slicing run carries the cut hooks; others carry none', () => {
  const settings = engineSettings(
    request({
      cut: {
        command: 'igor hook --item 7',
      },
    }),
  );
  const edits = 'Edit|Write|MultiEdit|NotebookEdit';
  expect(settings.hooks).toEqual({
    PostToolUse: [
      {
        hooks: [
          {
            command: 'igor hook --item 7 warn',
            type: 'command',
          },
        ],
        matcher: edits,
      },
    ],
    PreToolUse: [
      {
        hooks: [
          {
            command: 'igor hook --item 7 edit',
            type: 'command',
          },
        ],
        matcher: edits,
      },
      {
        hooks: [
          {
            command: 'igor hook --item 7 bash',
            timeout: 900,
            type: 'command',
          },
        ],
        matcher: 'Bash',
      },
    ],
  });
  expect(engineSettings(request()).hooks).toBeUndefined();
});
