import { withoutGitVars } from '../git/index.ts';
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
  try {
    const ran = Bun.spawnSync(
      [
        bin,
        ...args,
      ],
      {
        cwd: repo,
        env: withoutGitVars(),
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

export function openPr(bin: string, repo: string, req: PrRequest): PrResult {
  const listed = gh(bin, repo, [
    'pr',
    'list',
    '--head',
    req.branch,
    '--state',
    'open',
    '--json',
    'number,url',
  ]);
  if (!listed.ok) {
    return failed(listed.out);
  }
  const found = openOne(listed.out);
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
