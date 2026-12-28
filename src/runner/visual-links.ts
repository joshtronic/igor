import type { Kept } from '../git/index.ts';
import { keepFiles } from '../git/index.ts';
import { isRecord } from '../json/index.ts';
import type { Ctx } from './types.ts';

type Pic = {
  file: string;
  page: string;
  gif?: string;
};

function picsOf(side: unknown): Pic[] {
  return (Array.isArray(side) ? side : []).filter(isRecord).map((pic) => ({
    file: String(pic.file),
    page: String(pic.page),
    ...(typeof pic.gif === 'string'
      ? {
          gif: pic.gif,
        }
      : {}),
  }));
}

function keptAs(pics: Pic[], at: string): Kept[] {
  return pics.flatMap((pic, index) => [
    {
      from: pic.file,
      path: `${at}/${index + 1}.png`,
    },
    ...(pic.gif === undefined
      ? []
      : [
          {
            from: pic.gif,
            path: `${at}/${index + 1}.gif`,
          },
        ]),
  ]);
}

function cell(pics: Pic[], page: string, link: string, kind = 'png'): string {
  const index = pics.findIndex((pic) => pic.page === page);
  const pic = pics[index];
  return pic === undefined || (kind === 'gif' && pic.gif === undefined)
    ? '—'
    : `<img src="${link}/${index + 1}.${kind}?raw=true" width="400">`;
}

export function visualSection(ctx: Ctx, prUrl: string, sha: string): string {
  const proof = ctx.item.artifacts.proof;
  const visual = isRecord(proof) ? proof.visual : undefined;
  const before = picsOf(isRecord(visual) ? visual.base : undefined);
  const after = picsOf(isRecord(visual) ? visual.head : undefined);
  if (before.length + after.length === 0) {
    return '';
  }
  const at = `${ctx.item.id}/${sha}`;
  const kept = keepFiles(ctx.project.path, [
    ...keptAs(before, `${at}/before`),
    ...keptAs(after, `${at}/after`),
  ]);
  if (!kept.ok) {
    return `## Visual\n\nThe pictures weren't kept: ${kept.out}\n\n`;
  }
  const link = `${prUrl.replace(/\/pull\/\d+$/, '')}/blob/${kept.out}/${at}`;
  const pages = [
    ...new Set(
      [
        ...after,
        ...before,
      ].map((pic) => pic.page),
    ),
  ];
  return [
    '## Visual',
    '',
    '| Page | Before | After | Recording |',
    '|---|---|---|---|',
    ...pages.map(
      (page) =>
        `| \`${page}\` | ${cell(before, page, `${link}/before`)} | `
        + `${cell(after, page, `${link}/after`)} | `
        + `${cell(after, page, `${link}/after`, 'gif')} |`,
    ),
    '',
    '',
  ].join('\n');
}
