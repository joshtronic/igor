const evidenceLine = /^## Evidence\n\nOn `([0-9a-f]{7})`\.$/gm;

const sizeLine =
  /^📏 .*?\+(\d+) −(\d+)[^\n]*?(, all through \d+ merged PRs)?$/gm;

const sizeLimit = 400;

const ciLine = /^(✅|❌) `check` (\w+) on `([0-9a-f]{7})`/gm;

const failedRow = /^\| \[([^\]]+)\]\(#evidence-[\w-]+\) \| ❌/gm;

const brokenRed =
  /^\| \[Red\]\(#evidence-red\) \| ❌ [^|\n]*?; (a [^|\n]+?) \|$/gm;

function failedRows(body: string): string[] {
  const start = last(evidenceLine, body)?.index ?? body.length;
  const evidence = body.slice(start);
  return [
    ...[
      ...evidence.matchAll(failedRow),
    ]
      .map((row) => row[1])
      .filter((name) => name !== 'Red')
      .map((name) => `the evidence shows ${name} failed`),
    ...[
      ...evidence.matchAll(brokenRed),
    ].map((row) => `the evidence shows Red broke its rule: ${row[1]}`),
  ];
}

function last(pattern: RegExp, body: string): RegExpExecArray | undefined {
  return [
    ...body.matchAll(pattern),
  ].at(-1);
}

export function bodyProblems(body: string, branchSha: string): string[] {
  const sha = branchSha.slice(0, 7);
  const problems: string[] = [];
  const ran = last(evidenceLine, body)?.[1];
  if (!ran) {
    problems.push('the body has no evidence line');
  } else if (ran !== sha) {
    problems.push(`evidence ran on ${ran}, but the branch is at ${sha}`);
  }
  problems.push(...failedRows(body));
  const size = last(sizeLine, body);
  const changed = Number(size?.[1] ?? 0) + Number(size?.[2] ?? 0);
  if (!size) {
    problems.push('the body has no size line');
  } else if (changed > sizeLimit && !size[3]) {
    problems.push(`the PR changes ${changed} lines; the limit is ${sizeLimit}`);
  }
  const ci = last(ciLine, body);
  if (!ci) {
    problems.push('the body has no CI line');
  } else if (ci[3] !== sha) {
    problems.push(`CI ran on ${ci[3]}, but the branch is at ${sha}`);
  } else if (ci[2] !== 'pass') {
    problems.push('CI did not pass');
  }
  return problems;
}
