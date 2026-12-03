export function gitOutput(dir: string, args: string[]): string | undefined {
  const run = Bun.spawnSync(['git', '-C', dir, ...args]);
  return run.exitCode === 0 ? run.stdout.toString() : undefined;
}
