import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { bin, request } from './bench.ts';
import { extensionPath, piArgs, piEngine, piSettings } from './pi-engine.ts';

const fixtures = join(import.meta.dir, 'fixtures');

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
});

test('a slicing run hands pi the cut command; others do not', () => {
  const plain = request();
  expect(piSettings(plain)).toEqual({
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

test('pi refuses auto permissions before it starts', async () => {
  const req = request();
  const marker = join(req.cwd, 'ran');
  const engine = piEngine({
    permissions: 'auto',
    piBin: bin(`touch '${marker}'`),
  });
  await expect(engine.run(req)).rejects.toThrow('no sandbox yet');
  expect(existsSync(marker)).toBe(false);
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
    permissions: 'dangerous',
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
    permissions: 'dangerous',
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
    permissions: 'dangerous',
    piBin: bin('echo boom >&2; exit 1'),
  }).run(request());
  expect(ran.result).toBe('crash');
  expect(ran.reason).toContain('boom');
});

test('a pi run that outlives its timeout is timeout', async () => {
  const ran = await piEngine({
    permissions: 'dangerous',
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
    permissions: 'dangerous',
    piBin: bin(`printf '%s\\n' "$@" > '${args}'`),
  }).run(req);
  const lines = readFileSync(args, 'utf8').split('\n');
  const brief = after(lines, '--append-system-prompt') ?? '';
  expect(brief).toContain('igor-run-');
  expect(existsSync(brief)).toBe(false);
});
