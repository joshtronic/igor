#!/usr/bin/env bun
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

await Bun.sleep(Number(process.env.IGOR_FAKE_DELAY ?? 0));

const args = Bun.argv.slice(2);

const asked = args[args.indexOf('--append-system-prompt') + 1] ?? '';

const brief = existsSync(asked) ? readFileSync(asked, 'utf8') : asked;

const context = await Bun.stdin.text();

const isBuild = brief.startsWith('This run builds');

const isReview = brief.startsWith('This run reviews');

const opened = [
  ...context.matchAll(/^- #(\d+) at /gm),
].map((m) => Number(m[1]));

const spec = {
  doneWhen: [
    'dark.txt exists',
  ],
  goal: 'A dark mode',
  tests: [
    {
      catches: 'the file is missing',
      name: 'dark.txt is there',
    },
  ],
  tier: 'low',
};

const build = {
  commit: 'feat: add dark.txt',
  pushbacks: opened.map((id) => ({
    id,
    name: 'dark.test.ts',
    reason: 'the size is now tested',
    resolution: 'check',
  })),
  summary: 'Added dark.txt.',
};

const grade = {
  grade: 'A',
  notes: [],
};

if (isBuild) {
  writeFileSync('dark.txt', `dark mode, round ${opened.length + 1}\n`);
}

function artifact(): unknown {
  if (isReview) {
    return grade;
  }
  return isBuild ? build : spec;
}

for (const event of [
  {
    cwd: process.cwd(),
    type: 'session',
  },
  {
    type: 'agent_start',
  },
  {
    type: 'turn_start',
  },
  {
    message: {
      content: [
        {
          arguments: {},
          name: 'submit_result',
          type: 'toolCall',
        },
      ],
      role: 'assistant',
    },
    type: 'message_end',
  },
  {
    result: {
      details: artifact(),
    },
    toolName: 'submit_result',
    type: 'tool_execution_end',
  },
  {
    type: 'agent_settled',
  },
]) {
  console.log(JSON.stringify(event));
}
