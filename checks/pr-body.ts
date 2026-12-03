const evidenceLine = /^On `([0-9a-f]{7})`\.$/m;

const ciLine = /^(✅|❌) `check` (\w+) on `([0-9a-f]{7})`/m;

export function bodyProblems(body: string, branchSha: string): string[] {
  const sha = branchSha.slice(0, 7);
  const problems: string[] = [];
  const ran = evidenceLine.exec(body)?.[1];
  if (!ran) {
    problems.push('the body has no evidence line');
  } else if (ran !== sha) {
    problems.push(`evidence ran on ${ran}, but the branch is at ${sha}`);
  }
  const ci = ciLine.exec(body);
  if (!ci) {
    problems.push('the body has no CI line');
  } else if (ci[3] !== sha) {
    problems.push(`CI ran on ${ci[3]}, but the branch is at ${sha}`);
  } else if (ci[2] !== 'pass') {
    problems.push('CI did not pass');
  }
  return problems;
}
