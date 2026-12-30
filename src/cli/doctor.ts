import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { piModelsConfig, routingFix, routingProblem } from '../advise/index.ts';
import type { GithubApp } from '../git/index.ts';
import { appProblem } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import { readGithubApp, readModels, workRoles } from '../machine/index.ts';
import { findBrowser } from '../visual/index.ts';
import { crashFindings } from './crashes.ts';
import type { Ctx } from './ctx.ts';
import { projectFindings } from './doctor-projects.ts';
import { serverFindings } from './server.ts';

export type Probe = {
  exists: (path: string) => boolean;
  piDefault: () => string | undefined;
  piModels: () => unknown;
  platform: string;
  problem: (app: GithubApp) => string | undefined;
  run: (argv: string[]) => {
    code: number;
    out: string;
  };
  which: (bin: string) => string | null;
};

type Finding = {
  fix: string;
  isOk: boolean;
  name: string;
  isOptional?: boolean;
};

export function piDefault(
  dir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'),
): string | undefined {
  const file = join(dir, 'settings.json');
  if (!existsSync(file)) {
    return undefined;
  }
  const settings = parseJson(readFileSync(file, 'utf8'), file);
  const { defaultModel, defaultProvider } = isRecord(settings) ? settings : {};
  return typeof defaultModel === 'string' && typeof defaultProvider === 'string'
    ? `${defaultProvider}/${defaultModel}`
    : undefined;
}

const realProbe: Probe = {
  piDefault,
  exists: existsSync,
  piModels: piModelsConfig,
  platform: process.platform,
  problem: appProblem,
  run: (argv) => {
    const ran = Bun.spawnSync(argv, {
      stderr: 'pipe',
      stdout: 'pipe',
    });
    return {
      code: ran.exitCode,
      out: `${ran.stdout.toString()}${ran.stderr.toString()}`,
    };
  },
  which: (bin) => Bun.which(bin),
};

function installer(probe: Probe, linuxName: string, macName: string): string {
  return probe.platform === 'darwin'
    ? `brew install ${macName}`
    : `sudo apt install ${linuxName}`;
}

function tool(probe: Probe, bin: string, fix: string): Finding {
  return {
    fix,
    isOk: probe.which(bin) !== null,
    name: bin,
  };
}

function isNodeNew(probe: Probe): boolean {
  const out = probe.which('node')
    ? probe.run([
        'node',
        '--version',
      ]).out
    : '';
  const [major = 0, minor = 0] = out.replace(/^v/, '').split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 19);
}

const modelFix =
  'run pi and /login to a provider, or add a local one to '
  + '~/.pi/agent/models.json';

function piModels(probe: Probe, configDir: string): Finding[] {
  if (probe.which('pi') === null) {
    return [];
  }
  const listed = probe.run([
    'env',
    'PI_OFFLINE=1',
    'pi',
    '--list-models',
  ]);
  const known = listed.out
    .split('\n')
    .slice(1)
    .map((row) => row.trim().split(/\s+/).slice(0, 2).join('/'));
  const isListed = listed.code === 0 && listed.out.startsWith('provider');
  const models = readModels(configDir);
  const chosen = Object.entries(models);
  const fallback = probe.piDefault();
  const used = [
    ...chosen.map(([, model]) => model),
    ...(fallback && workRoles.some((role) => !models[role])
      ? [
          fallback,
        ]
      : []),
  ];
  return [
    {
      fix: modelFix,
      isOk: isListed,
      name: 'pi has a model',
    },
    ...chosen.map(([role, model]) => ({
      fix: `pi --list-models has no ${model}; igor model ${role} <another>`,
      isOk: known.includes(model),
      name: `${role} model ${model}`,
    })),
    ...piSignIns(probe, used),
  ];
}

function piSignIns(probe: Probe, models: string[]): Finding[] {
  return [
    ...new Set(models),
  ].map((model) => ({
    fix: `pi auth login ${model.split('/')[0]} --no-browser`,
    isOk:
      probe.run([
        'pi',
        'auth',
        'check',
        '--model',
        model,
      ]).code === 0,
    name: `pi signed in for ${model}`,
  }));
}

function advisorFindings(probe: Probe, configDir: string): Finding[] {
  const model = readModels(configDir).advise;
  if (model === undefined) {
    return [];
  }
  const problem = routingProblem(probe.piModels(), model);
  return [
    {
      fix: `${problem}; pi's models.json needs ${routingFix}`,
      isOk: problem === undefined,
      name: 'advisor stays in the US, kept by no one',
    },
  ];
}

function piFindings(probe: Probe, configDir: string): Finding[] {
  const fence =
    probe.platform === 'darwin'
      ? tool(probe, 'sandbox-exec', 'sandbox-exec ships with macOS')
      : tool(probe, 'bwrap', 'sudo apt install bubblewrap');
  return [
    {
      fix: installer(probe, 'nodejs (22.19 or later)', 'node'),
      isOk: isNodeNew(probe),
      name: 'node 22.19+',
    },
    tool(
      probe,
      'pi',
      'npm install -g --prefix ~/.local @earendil-works/pi-coding-agent',
    ),
    ...piModels(probe, configDir),
    ...advisorFindings(probe, configDir),
    fence,
  ];
}

function visualFindings(probe: Probe): Finding[] {
  const browser = probe.platform === 'darwin' ? 'google-chrome' : 'chromium';
  return [
    {
      fix: installer(probe, 'chromium', `--cask ${browser}`),
      isOk: findBrowser(probe.which, probe.exists) !== undefined,
      isOptional: true,
      name: 'chromium, for visual evidence',
    },
    {
      ...tool(probe, 'ffmpeg', installer(probe, 'ffmpeg', 'ffmpeg')),
      isOptional: true,
      name: 'ffmpeg, for visual evidence',
    },
  ];
}

function signInFindings(
  probe: Probe,
  gh: boolean,
  app: GithubApp | undefined,
): Finding[] {
  const login = {
    fix: 'gh auth login',
    isOk:
      gh
      && probe.run([
        'gh',
        'auth',
        'status',
      ]).code === 0,
    name: 'gh signed in',
  };
  if (!app) {
    return [
      login,
    ];
  }
  const problem = probe.problem(app);
  return [
    {
      fix: problem ?? '',
      isOk: problem === undefined,
      name: `GitHub App ${app.id} signs in`,
    },
  ];
}

export function findings(probe: Probe, configDir: string): Finding[] {
  const gh = probe.which('gh') !== null;
  return [
    tool(probe, 'git', installer(probe, 'git', 'git')),
    tool(probe, 'tmux', installer(probe, 'tmux', 'tmux')),
    tool(probe, 'gh', installer(probe, 'gh', 'gh')),
    ...signInFindings(probe, gh, readGithubApp(configDir)),
    ...piFindings(probe, configDir),
    ...visualFindings(probe),
  ];
}

export function doctor(ctx: Ctx, probe: Probe = realProbe): number {
  const found = [
    ...findings(probe, ctx.env.configDir),
    ...crashFindings(ctx.env.stateDir),
    ...serverFindings(probe.run, ctx.env.configDir),
    ...projectFindings(ctx),
  ];
  for (const finding of found) {
    const { fix, isOk, name } = finding;
    const miss = finding.isOptional ? '➖' : '❌';
    ctx.io.out(isOk ? `✅ ${name}` : `${miss} ${name}: ${fix}`);
  }
  return found.every((finding) => finding.isOk || finding.isOptional) ? 0 : 1;
}
