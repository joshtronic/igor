import { afterEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import {
  claudeArgs,
  claudeEngine,
  engineSettings,
  parseStream,
} from './claude.ts';
import type { RunRequest } from './index.ts';

const fixtures = join(import.meta.dir, 'fixtures');

function fixture(name: string): string[] {
  return readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean);
}

function request(over: Partial<RunRequest> = {}): RunRequest {
  const dir = mkdtempSync(join(tmpdir(), 'igor-engine-'));
  return {
    allowHosts: [
      'registry.npmjs.org',
    ],
    context: 'What is 2 + 2?',
    cwd: dir,
    logPath: join(dir, 'run.log'),
    maxTurns: 3,
    prompt: 'You answer questions.',
    role: 'pm',
    schema: {
      type: 'object',
    },
    timeoutMs: 5000,
    ...over,
  };
}

function after(args: string[], flag: string): string | undefined {
  return args[args.indexOf(flag) + 1];
}

const files = {
  prompt: '/tmp/prompt.md',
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
  expect(after(args, '--append-system-prompt-file')).toBe(files.prompt);
  expect(after(args, '--setting-sources')).toBe('project');
  expect(after(args, '--max-turns')).toBe('3');
  expect(parseJson(after(args, '--json-schema') ?? '', 'schema')).toEqual({
    type: 'object',
  });
});

test('claudeArgs never carries the prompt or the context', () => {
  const context = 'x'.repeat(300 * 1024);
  const args = claudeArgs(
    request({
      context,
      prompt: 'a secret role prompt',
    }),
    files,
  );
  expect(args.join(' ')).not.toContain('a secret role prompt');
  expect(args.every((a) => Buffer.byteLength(a) < 4096)).toBe(true);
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

test('a recorded success carries the structured artifact and usage', () => {
  expect(parseStream(fixture('success'))).toEqual({
    artifact: {
      answer: '4',
    },
    result: 'success',
    usage: {
      inputTokens: 2,
      outputTokens: 52,
    },
  });
});

test('a recorded turn limit is turn_limit with its reason', () => {
  expect(parseStream(fixture('turn-limit'))).toMatchObject({
    reason: 'Reached maximum number of turns (1)',
    result: 'turn_limit',
  });
});

test('an artifact that ignored the schema still comes back as success', () => {
  const parsed = parseStream(fixture('bad-artifact'));
  expect(parsed.result).toBe('success');
  expect(typeof parsed.artifact).toBe('string');
});

test('a recorded outage is api_unavailable with the error', () => {
  expect(parseStream(fixture('api-unavailable'))).toMatchObject({
    reason: expect.stringContaining('ECONNREFUSED'),
    result: 'api_unavailable',
  });
});

test('a rejected rate limit is usage_limit with when it resets', () => {
  expect(parseStream(fixture('usage-limit.synthetic'))).toMatchObject({
    result: 'usage_limit',
    retryAt: '2026-12-06T07:00:00.000Z',
  });
});

test('a stream with no result is a crash', () => {
  expect(
    parseStream([
      '{"type":"system","subtype":"init"}',
      'not json',
    ]),
  ).toEqual({
    reason: 'no result event',
    result: 'crash',
  });
});

test('any other error result is a crash with its text', () => {
  expect(
    parseStream([
      '[1]',
      '{"type":"result","is_error":true,"result":"Something else broke"}',
    ]),
  ).toMatchObject({
    reason: 'Something else broke',
    result: 'crash',
  });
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
  expect(Date.now() - started).toBeLessThan(2000);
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
