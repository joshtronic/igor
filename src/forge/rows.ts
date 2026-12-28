import { isRecord } from '../json/index.ts';

export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function coverageRow(coverage: unknown): string | undefined {
  if (!isRecord(coverage)) {
    return typeof coverage === 'string' ? coverage : undefined;
  }
  const covered = Number(coverage.covered);
  const tracked = Number(coverage.tracked);
  return tracked === 0
    ? 'no changed lines in the report'
    : `${covered} of ${counted(tracked, 'changed line')} `
        + `(${Math.round((covered / tracked) * 100)}%)`;
}

export function clonesRow(clones: unknown): string | undefined {
  if (!Array.isArray(clones)) {
    return undefined;
  }
  const copies = records(clones).map(
    (c) => `${String(c.at)} copies ${String(c.from)}`,
  );
  return copies.length === 0 ? 'no copied code' : copies.join(' · ');
}

const shown = 5;

export function callersRow(callers: unknown): string | undefined {
  if (!Array.isArray(callers)) {
    return undefined;
  }
  const named = records(callers).map((c) => {
    const at = Array.isArray(c.at) ? c.at.map(String) : [];
    const more = at.length > shown ? ` +${at.length - shown} more` : '';
    return at.length === 0
      ? `${String(c.name)}: none`
      : `${String(c.name)}: ${at.slice(0, shown).join(', ')}${more}`;
  });
  return named.length === 0 ? 'no changed functions' : named.join(' · ');
}

function sideRow(side: unknown): string {
  return Array.isArray(side) ? counted(side.length, 'page') : String(side);
}

export function visualRow(visual: unknown): string | undefined {
  if (!isRecord(visual)) {
    return typeof visual === 'string' ? visual : undefined;
  }
  return Array.isArray(visual.head) && Array.isArray(visual.base)
    ? `before and after of ${sideRow(visual.head)}, below`
    : `before: ${sideRow(visual.base)} · after: ${sideRow(visual.head)}`;
}
