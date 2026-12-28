import { signedEnv } from '../git/index.ts';
import { isRecord, parseJson } from '../json/index.ts';

export type PrRequest = {
  base: string;
  body: string;
  branch: string;
  title: string;
};

export type Opened = {
  number: number;
  url: string;
};

export type PrResult =
  | ({
      ok: true;
    } & Opened)
  | {
      ok: false;
      out: string;
    };

type Ran = {
  ok: boolean;
  out: string;
};

export function gh(bin: string, repo: string, args: string[], stdin = ''): Ran {
  const signed = signedEnv(repo);
  if ('error' in signed) {
    return {
      ok: false,
      out: signed.error,
    };
  }
  try {
    const ran = Bun.spawnSync(
      [
        bin,
        ...args,
      ],
      {
        cwd: repo,
        env: signed.env,
        stderr: 'pipe',
        stdin: Buffer.from(stdin),
        stdout: 'pipe',
      },
    );
    return {
      ok: ran.exitCode === 0,
      out: `${ran.stdout.toString()}${ran.stderr.toString()}`.trim(),
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      out: `${bin}: ${reason}`,
    };
  }
}

function openOne(out: string): Opened | undefined {
  const list = parseJson(out, 'gh pr list');
  const first = Array.isArray(list) ? list[0] : undefined;
  return isRecord(first)
    ? {
        number: Number(first.number),
        url: String(first.url),
      }
    : undefined;
}

function failed(out: string): PrResult {
  return {
    out,
    ok: false,
  };
}

function opened(ran: Ran, url: string): PrResult {
  if (!ran.ok) {
    return failed(ran.out);
  }
  return {
    url,
    number: Number(/\/(\d+)$/.exec(url)?.[1]),
    ok: true,
  };
}

function createPr(bin: string, repo: string, req: PrRequest): PrResult {
  const created = gh(
    bin,
    repo,
    [
      'pr',
      'create',
      '--base',
      req.base,
      '--head',
      req.branch,
      '--title',
      req.title,
      '--body-file',
      '-',
    ],
    req.body,
  );
  return opened(created, created.out.split('\n').at(-1) ?? '');
}

export type Found =
  | {
      ok: true;
      pr?: Opened;
    }
  | {
      ok: false;
      out: string;
    };

export function findOpenPr(bin: string, repo: string, branch: string): Found {
  const listed = gh(bin, repo, [
    'pr',
    'list',
    '--head',
    branch,
    '--state',
    'open',
    '--json',
    'number,url',
  ]);
  if (!listed.ok) {
    return failed(listed.out);
  }
  const pr = openOne(listed.out);
  return pr
    ? {
        pr,
        ok: true,
      }
    : {
        ok: true,
      };
}

export function closePr(
  bin: string,
  repo: string,
  prNumber: number,
  comment: string,
): Ran {
  return gh(bin, repo, [
    'pr',
    'close',
    String(prNumber),
    '--comment',
    comment,
  ]);
}

export function reopenPr(bin: string, repo: string, prNumber: number): Ran {
  return gh(bin, repo, [
    'pr',
    'reopen',
    String(prNumber),
  ]);
}

export function openPr(bin: string, repo: string, req: PrRequest): PrResult {
  const listed = findOpenPr(bin, repo, req.branch);
  if (!listed.ok) {
    return listed;
  }
  const found = listed.pr;
  if (!found) {
    return createPr(bin, repo, req);
  }
  const edit = [
    'pr',
    'edit',
    String(found.number),
    '--body-file',
    '-',
  ];
  return opened(gh(bin, repo, edit, req.body), found.url);
}
