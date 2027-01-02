export function next(
  jobs: readonly {
    blocked: boolean;
    id: number;
    priority: number;
  }[],
): number | null {
  let best: (typeof jobs)[number] | undefined;
  for (const job of jobs) {
    if (job.blocked === false && (!best || job.priority > best.priority)) {
      best = job;
    }
  }
  return best?.id ?? null;
}
