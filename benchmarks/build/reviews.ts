export function decision(
  events: readonly {
    sha: string;
    state: string;
  }[],
  head: string,
): string | null {
  let result: string | null = null;
  for (const event of events) {
    if (event.sha !== head) {
      continue;
    }
    if (event.state === 'DISMISSED') {
      result = null;
    }
    if (
      [
        'APPROVED',
        'CHANGES_REQUESTED',
      ].includes(event.state)
    ) {
      result = event.state;
    }
  }
  return result;
}
