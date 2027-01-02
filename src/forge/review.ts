import { isRecord, parseJson } from '../json/index.ts';
import { gh } from './github.ts';

export type ReviewNote = {
  author: string;
  body: string;
  id: number;
  url?: string;
};

export type ReviewSnapshot =
  | {
      changes: ReviewNote[];
      decision: string;
      ok: true;
    }
  | {
      ok: false;
      out: string;
    };

function json(out: string, what: string): unknown {
  return parseJson(out, what);
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value
        .flatMap((row) =>
          Array.isArray(row)
            ? row
            : [
                row,
              ],
        )
        .filter(isRecord)
    : [];
}

function ownerRepo(
  bin: string,
  repo: string,
):
  | string
  | {
      out: string;
    } {
  const ran = gh(bin, repo, [
    'repo',
    'view',
    '--json',
    'nameWithOwner',
  ]);
  if (!ran.ok) {
    return {
      out: ran.out,
    };
  }
  const value = json(ran.out, 'gh repo view');
  return isRecord(value) && typeof value.nameWithOwner === 'string'
    ? value.nameWithOwner
    : {
        out: 'gh repo view returned no repository name',
      };
}

function api(
  bin: string,
  repo: string,
  path: string,
):
  | unknown
  | {
      out: string;
    } {
  const ran = gh(bin, repo, [
    'api',
    path,
    '--paginate',
    '--slurp',
  ]);
  if (!ran.ok) {
    return {
      out: ran.out,
    };
  }
  return json(ran.out, `gh api ${path}`);
}

function note(value: Record<string, unknown>): ReviewNote | undefined {
  const id = Number(value.id);
  const body = typeof value.body === 'string' ? value.body.trim() : '';
  if (!Number.isSafeInteger(id) || body === '') {
    return undefined;
  }
  const user = isRecord(value.user) ? value.user : {};
  return {
    body,
    id,
    author: String(user.login ?? 'reviewer'),
    ...(typeof value.html_url === 'string'
      ? {
          url: value.html_url,
        }
      : {}),
  };
}

function changesFor(
  reviews: unknown,
  comments: unknown,
  conversation: unknown,
): ReviewNote[] {
  const requested = rows(reviews)
    .filter((r) => String(r.state).toUpperCase() === 'CHANGES_REQUESTED')
    .map((r) => Number(r.id));
  const reviewNotes = rows(reviews)
    .filter((r) => requested.includes(Number(r.id)))
    .map((r) =>
      note({
        ...r,
        body: String(r.body ?? 'requested changes'),
      }),
    )
    .filter((n): n is ReviewNote => n !== undefined);
  const commentsOnReviews = rows(comments)
    .filter((c) => requested.includes(Number(c.pull_request_review_id)))
    .map(note)
    .filter((n): n is ReviewNote => n !== undefined);
  return [
    ...reviewNotes,
    ...commentsOnReviews,
    ...rows(conversation)
      .map(note)
      .filter((n): n is ReviewNote => n !== undefined),
  ]
    .toSorted((a, b) => a.id - b.id)
    .filter((n, index, all) => index === 0 || all[index - 1]?.id !== n.id);
}

function reviewInfo(
  bin: string,
  repo: string,
  number: number,
):
  | {
      info: Record<string, unknown>;
      owner: string;
    }
  | {
      out: string;
    } {
  const owner = ownerRepo(bin, repo);
  if (typeof owner !== 'string') {
    return {
      out: owner.out,
    };
  }
  const head = gh(bin, repo, [
    'pr',
    'view',
    String(number),
    '--json',
    'reviewDecision,headRefOid',
  ]);
  if (!head.ok) {
    return {
      out: head.out,
    };
  }
  const info = json(head.out, 'gh pr view');
  return isRecord(info)
    ? {
        info,
        owner,
      }
    : {
        out: 'gh pr view returned no pull request',
      };
}

function decisionFor(info: Record<string, unknown>, reviews: unknown): string {
  if (info.reviewDecision || !info.headRefOid) {
    return String(info.reviewDecision ?? '');
  }
  const requests = new Set<string>();
  for (const review of rows(reviews)) {
    if (review.commit_id !== info.headRefOid || !isRecord(review.user)) {
      continue;
    }
    const author = String(review.user.login);
    if (review.state === 'CHANGES_REQUESTED') {
      requests.add(author);
    }
    if (
      [
        'APPROVED',
        'DISMISSED',
      ].includes(String(review.state))
    ) {
      requests.delete(author);
    }
  }
  return requests.size ? 'CHANGES_REQUESTED' : '';
}

export function reviewSnapshot(
  bin: string,
  repo: string,
  number: number,
): ReviewSnapshot {
  const state = reviewInfo(bin, repo, number);
  if ('out' in state) {
    return {
      ok: false,
      out: state.out,
    };
  }
  const { info, owner } = state;
  const prefix = `repos/${owner}/pulls/${number}`;
  const reviews = api(bin, repo, `${prefix}/reviews`);
  if (isRecord(reviews) && typeof reviews.out === 'string') {
    return {
      ok: false,
      out: reviews.out,
    };
  }
  const comments = api(bin, repo, `${prefix}/comments`);
  if (isRecord(comments) && typeof comments.out === 'string') {
    return {
      ok: false,
      out: comments.out,
    };
  }
  const conversation = api(
    bin,
    repo,
    `repos/${owner}/issues/${number}/comments`,
  );
  if (isRecord(conversation) && typeof conversation.out === 'string') {
    return {
      ok: false,
      out: conversation.out,
    };
  }
  return {
    changes: changesFor(reviews, comments, conversation),
    decision: decisionFor(info, reviews),
    ok: true,
  };
}
