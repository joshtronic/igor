import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { routingFix, usBase } from '../advise/index.ts';
import { parseJson } from '../json/index.ts';
import type { Probe } from './doctor.ts';
import { findings } from './doctor.ts';
import { createCli } from './world.ts';

function outOf(argv: string[], node: string): string {
  if (argv.includes('--list-models')) {
    return 'provider  model     context\nollama    qwen3:8b  32.8K\n';
  }
  return argv[0] === 'node' ? node : '';
}

function probe(
  platform: string,
  has: string[],
  node = 'v24.1.0',
  signedIn = true,
  piModels: unknown = undefined,
): Probe {
  return {
    platform,
    exists: (): boolean => false,
    keyProblem: (): string | undefined => undefined,
    piDefault: (): string | undefined => undefined,
    piModels: (): unknown => piModels,
    problem: (app): string | undefined =>
      app.id === '1'
        ? '[forge] GitHub App sign-in: /app answered 401'
        : undefined,
    run: (argv) => ({
      code: signedIn ? 0 : 1,
      out: outOf(argv, node),
    }),
    which: (bin) => (has.includes(bin) ? `/usr/bin/${bin}` : null),
  };
}

function missing(found: ReturnType<typeof findings>): string[] {
  return found
    .filter((f) => !(f.isOk || f.isOptional))
    .map((f) => `${f.name}: ${f.fix}`);
}

test('a Linux machine needs new node, pi and bubblewrap', () => {
  const cli = createCli();
  const tools = [
    'git',
    'tmux',
    'gh',
    'node',
  ];
  expect(
    missing(findings(probe('linux', tools, 'v22.18.0'), cli.configDir)),
  ).toEqual([
    'node 22.19+: sudo apt install nodejs (22.19 or later)',
    'pi: npm install -g --prefix ~/.local @earendil-works/pi-coding-agent',
    'bwrap: sudo apt install bubblewrap',
  ]);
  expect(missing(findings(probe('linux', []), cli.configDir))).toContain(
    'node 22.19+: sudo apt install nodejs (22.19 or later)',
  );
  const ready = probe(
    'linux',
    [
      ...tools,
      'pi',
      'bwrap',
    ],
    'v22.19.0',
  );
  expect(missing(findings(ready, cli.configDir))).toEqual([]);
});

test('a macOS machine fences with sandbox-exec', () => {
  const cli = createCli();
  const mac = probe(
    'darwin',
    [
      'git',
      'tmux',
      'gh',
      'node',
      'pi',
    ],
    'v26.2.0',
    false,
  );
  expect(missing(findings(mac, cli.configDir))).toEqual([
    'gh signed in: gh auth login',
    'pi has a model: run pi and /login to a provider, or add a local one '
      + 'to ~/.pi/agent/models.json',
    'sandbox-exec: sandbox-exec ships with macOS',
  ]);
});

test('doctor lists each check and fails while one is missing', async () => {
  const ran = await createCli().run('doctor');
  const lines = ran.out.split('\n');
  expect(lines.every((line) => /^(✅|❌|➖) /.test(line))).toBe(true);
  expect(ran.code).toBe(lines.some((line) => line.startsWith('❌')) ? 1 : 0);
});

test('chromium and ffmpeg are asked for, but optional', () => {
  const cli = createCli();
  const optional = findings(probe('linux', []), cli.configDir)
    .filter((f) => f.isOptional)
    .map((f) => `${f.isOk} ${f.name}: ${f.fix}`);
  expect(optional).toEqual([
    'false chromium, for visual evidence: sudo apt install chromium',
    'false ffmpeg, for visual evidence: sudo apt install ffmpeg',
  ]);
  const mac = findings(
    probe('darwin', [
      'ffmpeg',
    ]),
    cli.configDir,
  ).filter((f) => f.isOptional);
  expect(mac.map((f) => f.fix)).toEqual([
    'brew install --cask google-chrome',
    'brew install ffmpeg',
  ]);
  expect(mac.map((f) => f.isOk)).toEqual([
    false,
    true,
  ]);
});

test('with a GitHub App, the App signs in instead of gh', async () => {
  const cli = createCli();
  const all = probe(
    'linux',
    [
      'git',
      'tmux',
      'gh',
      'node',
      'pi',
      'bwrap',
    ],
    'v22.19.0',
  );
  for (const [id, fix] of [
    [
      '123',
      '',
    ],
    [
      '1',
      '[forge] GitHub App sign-in: /app answered 401',
    ],
  ]) {
    writeFileSync(
      join(cli.configDir, 'config.json'),
      JSON.stringify({
        githubApp: {
          id,
          key: '/keys/app.pem',
        },
      }),
    );
    const names = findings(all, cli.configDir).map((f) => f.name);
    expect(names).toContain(`GitHub App ${id} signs in`);
    expect(names).not.toContain('gh signed in');
    expect(missing(findings(all, cli.configDir))).toEqual(
      fix === ''
        ? []
        : [
            `GitHub App ${id} signs in: ${fix}`,
          ],
    );
  }
});

test("a pi machine's chosen models must be ones pi lists", async () => {
  const cli = createCli();
  await cli.run('model', 'build', 'ollama/qwen3:8b');
  await cli.run('model', 'review', 'github-copilot/gpt-5');
  const ready = probe(
    'linux',
    [
      'git',
      'tmux',
      'gh',
      'node',
      'pi',
      'bwrap',
    ],
    'v22.19.0',
  );
  const found = findings(ready, cli.configDir);
  expect(found.map((f) => f.name)).toContain('build model ollama/qwen3:8b');
  expect(missing(found)).toEqual([
    'review model github-copilot/gpt-5: pi --list-models has no '
      + 'github-copilot/gpt-5; igor model review <another>',
  ]);
});

test('a pi machine is signed in for each model it uses', async () => {
  const cli = createCli();
  await cli.run('model', 'build', 'ollama/qwen3:8b');
  const ready = probe(
    'linux',
    [
      'git',
      'tmux',
      'gh',
      'node',
      'pi',
      'bwrap',
    ],
    'v22.19.0',
  );
  const expired: Probe = {
    ...ready,
    piDefault: () => 'google-ai-ultra/gemini-3.5-flash-lite',
    run: (argv) =>
      argv.includes('auth')
      && argv.includes('google-ai-ultra/gemini-3.5-flash-lite')
        ? {
            code: 1,
            out: 'not_ready\n',
          }
        : ready.run(argv),
  };
  const found = findings(expired, cli.configDir);
  expect(found.map((f) => f.name)).toContain(
    'pi signed in for ollama/qwen3:8b',
  );
  expect(missing(found)).toEqual([
    'pi signed in for google-ai-ultra/gemini-3.5-flash-lite: '
      + 'pi auth login google-ai-ultra --no-browser',
  ]);
});

function advisorFixes(config: unknown, configDir: string): string[] {
  const tools = [
    'git',
    'tmux',
    'gh',
    'node',
    'pi',
    'bwrap',
  ];
  return findings(probe('linux', tools, 'v22.19.0', true, config), configDir)
    .filter((f) => f.name === 'advise model stays in the US, kept by no one')
    .map((f) => (f.isOk ? 'ok' : f.fix));
}

test('an advise model must stay in the US with nothing kept', async () => {
  const cli = createCli();
  await cli.run('model', 'advise', 'openrouter/deepseek/deepseek-v4.1-flash');
  expect(advisorFixes(undefined, cli.configDir)).toEqual([
    `pi's models.json must send openrouter to ${usBase}; `
      + `pi's models.json needs ${routingFix}`,
  ]);
  expect(advisorFixes(parseJson(routingFix, 'fix'), cli.configDir)).toEqual([
    'ok',
  ]);
});
