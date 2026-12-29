import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { bin, request } from './bench.ts';
import { extensionPath, piArgs, piEngine, piSettings } from './pi-engine.ts';

const fixtures = join(import.meta.dir, 'fixtures');

const signedOut = {
  message: {
    content: [],
    errorMessage: '401 Your sign-in ended. Please sign in again.',
    role: 'assistant',
    stopReason: 'error',
  },
  type: 'message_end',
};

function after(args: string[], flag: string): string | undefined {
  return args[args.indexOf(flag) + 1];
}

test('piArgs asks for json with only igor extension loaded', () => {
  const args = piArgs('/tmp/brief.md', 'fake/m');
  for (const flag of [
    '-p',
    '--no-session',
    '-ne',
    '--no-mcp',
    '-nc',
  ]) {
    expect(args).toContain(flag);
  }
  expect(after(args, '--mode')).toBe('json');
  expect(after(args, '-e')).toBe(extensionPath);
  expect(existsSync(extensionPath)).toBe(true);
  expect(after(args, '--append-system-prompt')).toBe('/tmp/brief.md');
  expect(after(args, '--model')).toBe('fake/m');
  expect(piArgs('/tmp/brief.md')).not.toContain('--model');
  expect(args).not.toContain('--tools');
});

test('a slicing run hands pi the cut command; others do not', () => {
  const plain = request();
  expect(piSettings(plain)).toEqual({
    fence: {
      allowHosts: plain.allowHosts,
    },
    maxTurns: 3,
    schema: plain.schema,
  });
  const slicing = request({
    cut: {
      command: 'igor hook --item 4 --base main',
    },
  });
  expect(piSettings(slicing).cut).toBe('igor hook --item 4 --base main');
});

test('brief by file, context by stdin, settings by env', async () => {
  const req = request();
  const seen = join(req.cwd, 'seen');
  const fixture = join(fixtures, 'pi-success.jsonl');
  const script = [
    `cp "$IGOR_PI_SETTINGS" '${seen}.json'`,
    'for a; do',
    '  [ "$was" = --append-system-prompt ] && cp "$a" brief; was=$a',
    'done',
    `cat > '${seen}'`,
    `cat '${fixture}'`,
  ].join('\n');
  const ran = await piEngine({
    piBin: bin(script),
  }).run(req);
  expect(readFileSync(seen, 'utf8')).toBe('What is 2 + 2?');
  expect(readFileSync(join(req.cwd, 'brief'), 'utf8')).toBe(req.brief);
  const settings = parseJson(readFileSync(`${seen}.json`, 'utf8'), 'seen');
  expect(settings).toEqual(piSettings(req));
  expect(ran.result).toBe('success');
  expect(readFileSync(req.logPath, 'utf8')).toBe(readFileSync(fixture, 'utf8'));
});

test('the run turn limit reaches the stream parser', async () => {
  const ran = await piEngine({
    piBin: bin(`echo '{"type":"turn_start"}'; echo '{"type":"turn_start"}'`),
  }).run(
    request({
      maxTurns: 1,
    }),
  );
  expect(ran.result).toBe('turn_limit');
});

test('a pi that exits with no result is a crash with its stderr', async () => {
  const ran = await piEngine({
    piBin: bin('echo boom >&2; exit 1'),
  }).run(request());
  expect(ran.result).toBe('crash');
  expect(ran.reason).toContain('boom');
});

test('a pi run that outlives its timeout is timeout', async () => {
  const ran = await piEngine({
    piBin: bin('sleep 5'),
  }).run(
    request({
      timeoutMs: 200,
    }),
  );
  expect(ran.result).toBe('timeout');
});

test('the pi run removes its scratch folder when it is done', async () => {
  const req = request();
  const args = join(req.cwd, 'args');
  await piEngine({
    piBin: bin(`printf '%s\\n' "$@" > '${args}'`),
  }).run(req);
  const lines = readFileSync(args, 'utf8').split('\n');
  const brief = after(lines, '--append-system-prompt') ?? '';
  expect(brief).toContain('igor-run-');
  expect(existsSync(brief)).toBe(false);
});

test('a pi run across repos fences in its other worktrees', () => {
  expect(
    piSettings(
      request({
        dirs: [
          '/w/api',
        ],
      }),
    ).fence,
  ).toEqual({
    allowHosts: [
      'registry.npmjs.org',
    ],
    also: [
      '/w/api',
    ],
  });
});

test("a request's model wins over the engine's", () => {
  expect(after(piArgs('/tmp/brief.md', 'fake/m', 'big/m'), '--model')).toBe(
    'big/m',
  );
});

test('the pi log grows while the run is still going', async () => {
  const req = request();
  const go = join(req.cwd, 'go');
  const running = piEngine({
    piBin: bin(
      [
        `echo '{"type":"session"}'`,
        `while [ ! -f '${go}' ]; do sleep 0.05; done`,
        `cat '${join(fixtures, 'pi-success.jsonl')}'`,
      ].join('\n'),
    ),
  }).run(req);
  let seen = '';
  for (let i = 0; i < 100 && seen === ''; i += 1) {
    await Bun.sleep(20);
    seen = existsSync(req.logPath) ? readFileSync(req.logPath, 'utf8') : '';
  }
  writeFileSync(go, '');
  expect(seen).toBe('{"type":"session"}\n');
  expect((await running).result).toBe('success');
  const log = readFileSync(req.logPath, 'utf8');
  expect(log).not.toContain('is not JSON');
});

test('the pi log notes each stream line igor could not read', async () => {
  const req = request();
  await piEngine({
    piBin: bin(
      `echo 'half a line'; cat '${join(fixtures, 'pi-success.jsonl')}'`,
    ),
  }).run(req);
  const log = readFileSync(req.logPath, 'utf8');
  expect(log).toStartWith('half a line\n');
  expect(log).toContain('igor: stream line 1 is not JSON');
});

test('a pi that is not signed in stops with how to sign in', async () => {
  const ran = await piEngine({
    model: 'openai-codex/gpt-5.5',
    piBin: bin('echo "No API key found for openai-codex." >&2; exit 1'),
  }).run(request());
  expect(ran.result).toBe('auth_failed');
  expect(ran.reason).toEndWith(
    'sign in with pi auth login openai-codex --no-browser',
  );
  const expired = await piEngine({
    piBin: bin(
      `echo '${JSON.stringify(signedOut)}'; echo '{"type":"agent_settled"}'`,
    ),
  }).run(
    request({
      model: 'google-ai-ultra/gemini-neon',
    }),
  );
  expect(expired.result).toBe('auth_failed');
  expect(expired.reason).toContain('pi auth login google-ai-ultra');
});

test('a model pi cannot find stops with how to pick another', async () => {
  const ran = await piEngine({
    piBin: bin(`echo 'Error: Model "nobody/none" not found.' >&2; exit 1`),
  }).run(request());
  expect(ran.result).toBe('model_unavailable');
  expect(ran.reason).toContain('igor model <role> <provider/model>');
});

test('a run can keep pi to a few tools and the submit one', () => {
  const tools = [
    'read',
    'grep',
  ];
  expect(
    after(piArgs('/tmp/brief.md', undefined, undefined, tools), '--tools'),
  ).toBe('read,grep,submit_result');
});
