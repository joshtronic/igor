const live = new Set<number>();

let isGuarded = false;

export function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    const isGone =
      error instanceof Error && 'code' in error && error.code === 'ESRCH';
    if (!isGone) {
      throw error;
    }
  }
}

export function killRuns(): void {
  for (const pid of live) {
    killGroup(pid);
  }
  live.clear();
}

export function leave(signal: NodeJS.Signals): void {
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

export function guardRuns(): void {
  if (!isGuarded) {
    isGuarded = true;
    process.on('exit', killRuns);
    process.on('SIGINT', leave);
    process.on('SIGTERM', leave);
  }
}

export function track(pid: number): void {
  live.add(pid);
}

export function untrack(pid: number): void {
  live.delete(pid);
}
