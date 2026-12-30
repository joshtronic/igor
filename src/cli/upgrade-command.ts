import { igorVersion, readMode } from '../machine/index.ts';
import type { Ctx } from './ctx.ts';
import { usage } from './ctx.ts';
import type { Ran } from './upgrade.ts';
import { installedWrapper, upgrade } from './upgrade.ts';

export function spawned(argv: string[]): Ran {
  const { exitCode, stderr, stdout } = Bun.spawnSync(argv, {
    stderr: 'pipe',
    stdin: 'ignore',
  });
  return {
    code: exitCode,
    out: [
      stdout,
      stderr,
    ]
      .map(String)
      .join(''),
  };
}

export function upgradeCommand(
  ctx: Ctx,
  run: (argv: string[]) => Ran = spawned,
  wrapper = installedWrapper(),
): number {
  if (ctx.args.length > 0) {
    return usage(ctx, 'upgrade');
  }
  const done = upgrade({
    run,
    wrapper,
    current: igorVersion(),
    gh: ctx.env.ghBin,
  });
  ctx.io.out(done.line);
  const isServer = readMode(ctx.env.configDir) === 'server';
  if (done.isNew && isServer && !ctx.env.isService) {
    const restarted = run([
      'systemctl',
      '--user',
      'restart',
      'igor',
    ]);
    ctx.io.out(
      restarted.code === 0
        ? 'the igor service restarted on it'
        : `the igor service did not restart: ${restarted.out.trim()}`,
    );
  }
  return done.code;
}
