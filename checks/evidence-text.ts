import type { Case, Ran } from './evidence-run.ts';

export const fence = '```';

const errorLine = /^error: |^\w*Error: |^Expected|^Received/;

export function mark(code: number): string {
  return code === 0 ? '✅' : '❌';
}

export function outcome(ran: Ran): string {
  if (ran.timedOutAfter !== undefined) {
    return `timed out after ${ran.timedOutAfter / 1_000}s ❌`;
  }
  return `exit ${ran.code} ${mark(ran.code)}`;
}

export function command(parts: string[]): string {
  return `\`${parts.join(' ')}\``;
}

export function caseLine(testCase: Case, name = testCase.name): string {
  if (testCase.skipped) {
    return `- ⏭️ ${name} (skipped)`;
  }
  return `- ${testCase.passed ? '✅' : '❌'} ${name}`;
}

export function caseList(list: Case[]): string {
  return list.map((c) => caseLine(c)).join('\n');
}

export function errors(ran: Ran): string {
  const kept = ran.out.split('\n').filter((l) => errorLine.test(l));
  return kept.length > 0 ? `${fence}\n${kept.join('\n')}\n${fence}` : '';
}

export function paragraphs(parts: string[]): string {
  return parts.filter(Boolean).join('\n\n');
}
