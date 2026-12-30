import { igorVersion, readMode } from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { endDrain, startDrain } from './drain.ts';
import type { UpgradeDeps } from './upgrade.ts';
import { installedWrapper, isNewer, latestTag, upgrade } from './upgrade.ts';
import { spawned } from './upgrade-command.ts';

export type ReleaseDeps = UpgradeDeps & {
  clock: () => number;
  isServer: boolean;
  out: (line: string) => void;
  stateDir: string;
};

export type Released = (running: number) => boolean;

type Seen = {
  checkedAt: number;
  told: Set<string>;
  draining?: string;
};

const checkMs = 10 * 60_000;

function didUpgrade(deps: ReleaseDeps, seen: Seen, running: number): boolean {
  if (running > 0) {
    return false;
  }
  seen.draining = undefined;
  const done = upgrade(deps);
  deps.out(done.line);
  if (done.isNew !== true) {
    endDrain(deps.stateDir);
  }
  return done.isNew === true;
}

function noticed(deps: ReleaseDeps, seen: Seen): void {
  seen.checkedAt = deps.clock();
  const tag = latestTag(deps.run, deps.gh);
  if (!tag || seen.told.has(tag) || !isNewer(tag, deps.current)) {
    return;
  }
  seen.told.add(tag);
  if (!deps.isServer) {
    deps.out(
      `Igor ${tag} is out: brew upgrade igor, or run the installer again`,
    );
    return;
  }
  deps.out(`Igor ${tag} is out: the workers stop between steps to take it`);
  startDrain(deps.stateDir);
  seen.draining = tag;
}

export function releaseWatch(deps: ReleaseDeps): Released {
  const seen: Seen = {
    checkedAt: Number.NEGATIVE_INFINITY,
    told: new Set(),
  };
  return (running) => {
    if (seen.draining) {
      return didUpgrade(deps, seen, running);
    }
    if (deps.clock() - seen.checkedAt >= checkMs) {
      noticed(deps, seen);
    }
    return false;
  };
}

export function releaseOf(ctx: Ctx, out = ctx.io.out): Released {
  endDrain(ctx.env.stateDir);
  return releaseWatch({
    out,
    clock: Date.now,
    current: igorVersion(),
    gh: ctx.env.ghBin,
    isServer: readMode(ctx.env.configDir) === 'server',
    run: spawned,
    stateDir: ctx.env.stateDir,
    wrapper: installedWrapper(),
  });
}
