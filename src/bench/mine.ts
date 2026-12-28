import { gitOutput } from '../git/index.ts';

export type Task = {
  base: string;
  head: string;
  number: number;
  spec: string;
  tests: string[];
};

const prTitle = /^((?:feat|fix)(?:\([^)]*\))?!?: .+) \(#(\d+)\)$/;

const testPath =
  /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+$/;

function testsBetween(repo: string, base: string, head: string): string[] {
  const names = gitOutput(repo, [
    'diff',
    '--name-only',
    '--diff-filter=AM',
    base,
    head,
  ]);
  return (names ?? '').split('\n').filter((name) => testPath.test(name));
}

function taskOf(repo: string, entry: string): Task | undefined {
  const [, parents = '', message = ''] = entry.split('\x1f');
  const [base, head] = parents.split(' ');
  const [subject = '', ...rest] = message.trim().split('\n');
  const title = prTitle.exec(subject);
  if (!(title && base && head)) {
    return undefined;
  }
  const tests = testsBetween(repo, base, head);
  const intro = rest.join('\n').split('\n## Evidence')[0]?.trim() ?? '';
  return tests.length === 0
    ? undefined
    : {
        base,
        head,
        tests,
        number: Number(title[2]),
        spec: [
          title[1],
          intro,
        ]
          .filter(Boolean)
          .join('\n\n'),
      };
}

export function mineTasks(repo: string, count = 10, ref = 'HEAD'): Task[] {
  const log = gitOutput(repo, [
    'log',
    '--first-parent',
    '--merges',
    '--format=%H%x1f%P%x1f%B%x1e',
    ref,
  ]);
  const tasks: Task[] = [];
  for (const entry of (log ?? '').split('\x1e')) {
    const task = taskOf(repo, entry);
    if (task) {
      tasks.push(task);
    }
    if (tasks.length === count) {
      break;
    }
  }
  return tasks;
}
