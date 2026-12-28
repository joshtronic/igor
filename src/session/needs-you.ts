import type { ItemState } from '../item/index.ts';
import { isRecord } from '../json/index.ts';

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function notesOf(item: ItemState): string[] {
  const grade = item.artifacts.grade;
  const notes = isRecord(grade)
    ? records(grade.lenses).flatMap((lens) =>
        records(lens.notes).map(
          (n) =>
            `- ${String(lens.lens)}, ${String(n.file)}:${String(n.line)}: `
            + String(n.note),
        ),
      )
    : [];
  return notes.length === 0
    ? []
    : [
        '',
        `The reviewers graded it ${String(isRecord(grade) && grade.grade)}:`,
        ...notes,
      ];
}

function whyOf(item: ItemState): string {
  if (item.stuck !== null) {
    return `needs you: ${item.stuck}`;
  }
  const pr = item.artifacts.pr;
  const url = isRecord(pr) && typeof pr.url === 'string' ? ` (${pr.url})` : '';
  return `is waiting on your review${url}`;
}

function waysOut(item: ItemState): string[] {
  const id = item.id;
  return item.stuck === null
    ? [
        `- \`igor approve ${id}\` to approve it;`,
        `- \`igor push ${id} "<what to change>"\` to send it back to build.`,
      ]
    : [
        `- \`igor retry ${id} "<what we changed>"\` to send it on again,`,
        '  after we fix what we can here and commit it.',
      ];
}

export function isNeedingYou(item: ItemState): boolean {
  return item.stuck !== null || item.step === 'review';
}

export function needsYouPrompt(item: ItemState, base: string): string {
  return [
    `#${item.id} "${item.title}" ${whyOf(item)}.`,
    ...notesOf(item),
    '',
    `The change is on this worktree's branch: \`git diff ${base}...HEAD\`.`,
    'Read it, tell me what you make of it, and talk it through with me.',
    "When it's settled, run the one we agree on:",
    ...waysOut(item),
  ].join('\n');
}
