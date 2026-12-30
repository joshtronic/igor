import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const repo = 'joshtronic/igor';

export type Ran = {
  code: number;
  out: string;
};

export type UpgradeDeps = {
  current: string;
  run: (argv: string[]) => Ran;
  gh?: string;
  wrapper?: string;
};

export type Upgraded = {
  code: number;
  line: string;
  isNew?: boolean;
};

export function installedWrapper(
  dir = import.meta.dir,
  home = homedir(),
  dataHome = process.env.XDG_DATA_HOME,
): string | undefined {
  const data = join(dataHome ?? join(home, '.local', 'share'), 'igor');
  return dir.startsWith(`${data}/releases/`)
    ? join(home, '.local', 'bin', 'igor')
    : undefined;
}

function parts(version: string): number[] {
  return version.replace(/^v/, '').split(/[.+-]/).slice(0, 3).map(Number);
}

export function isNewer(tag: string, current: string): boolean {
  const [want, have] = [
    parts(tag),
    parts(current),
  ];
  const at = want.findIndex((part, i) => part !== (have[i] ?? 0));
  return at >= 0 && (want[at] ?? 0) > (have[at] ?? 0);
}

export function latestTag(
  run: UpgradeDeps['run'],
  gh = 'gh',
): string | undefined {
  const ran = run([
    gh,
    'api',
    `repos/${repo}/releases/latest`,
    '--jq',
    '.tag_name',
  ]);
  const tag = ran.out.trim();
  return ran.code === 0 && /^v\d/.test(tag) ? tag : undefined;
}

function installed(deps: UpgradeDeps, wrapper: string, tag: string): Upgraded {
  const saved = readFileSync(wrapper, 'utf8');
  const url = `https://raw.githubusercontent.com/${repo}/${tag}/install.sh`;
  const install = deps.run([
    'sh',
    '-c',
    'set -e; f=$(mktemp); curl -fsSL "$1" -o "$f"; IGOR_VERSION="$2" bash "$f"',
    'sh',
    url,
    tag,
  ]);
  const isInstalled =
    install.code === 0
    && readFileSync(wrapper, 'utf8').includes(`/releases/${tag}/`);
  const doctor = isInstalled
    ? deps.run([
        wrapper,
        'doctor',
      ])
    : install;
  if (!isInstalled || doctor.code !== 0) {
    writeFileSync(wrapper, saved);
    const failed = isInstalled ? 'failed igor doctor' : 'did not install';
    const tail = doctor.out.trimEnd().split('\n').slice(-10).filter(Boolean);
    return {
      code: 1,
      line: [
        `${tag} ${failed}; back on ${deps.current}`,
        ...tail,
      ].join('\n'),
    };
  }
  return {
    code: 0,
    isNew: true,
    line: `Igor upgraded from ${deps.current} to ${tag}`,
  };
}

export function upgrade(deps: UpgradeDeps): Upgraded {
  if (deps.wrapper === undefined) {
    return {
      code: 1,
      line:
        'igor upgrade updates an Igor the installer put in place; '
        + 'brew upgrade igor updates a Homebrew one',
    };
  }
  const tag = latestTag(deps.run, deps.gh);
  if (tag === undefined) {
    return {
      code: 1,
      line: `gh api repos/${repo}/releases/latest found no release`,
    };
  }
  return isNewer(tag, deps.current)
    ? installed(deps, deps.wrapper, tag)
    : {
        code: 0,
        line: `Igor ${deps.current} is the latest`,
      };
}
