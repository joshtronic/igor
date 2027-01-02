const absolute = new RegExp(
  String.raw`resets?[_ ]at["': ]+(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d`
    + String.raw`(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)|(?:\d{10}|\d{13})\b)`,
  'i',
);

const delay = /retry[-_ ]after["': ]+(\d+(?:\.\d+)?)\b/i;

const units = /^(\d+(?:\.\d+)?)\s*(days?|hours?|minutes?|seconds?|[dhms])/i;

function secondsIn(message: string): number {
  const retry = delay.exec(message)?.[1];
  if (retry) {
    return Number(retry);
  }
  let rest = message.split(/\b(?:resets?|try again|retry) in\s+/i)[1] ?? '';
  let seconds = 0;
  const factors: Record<string, number> = {
    d: 86_400,
    h: 3_600,
    m: 60,
    s: 1,
  };
  while (true) {
    const match = units.exec(rest);
    if (!match) {
      return seconds;
    }
    const key = match[2]?.toLowerCase().charAt(0) ?? '';
    seconds += Number(match[1]) * (factors[key] ?? 0);
    rest = rest.slice(match[0].length).trimStart();
  }
}

export function resetAt(message: string): string | undefined {
  const now = Date.now();
  const stamp = absolute.exec(message)?.[1];
  let at = now + secondsIn(message) * 1_000;
  if (stamp) {
    at =
      stamp.includes('T') || stamp.includes('t')
        ? Date.parse(stamp)
        : Number(stamp) * (stamp.length === 10 ? 1_000 : 1);
  }
  const date = new Date(at);
  return date.getTime() > now ? date.toISOString() : undefined;
}

export function isUsageLimit(message: string): boolean {
  return /^429\b|rate limit|usage limit|quota/i.test(message);
}
