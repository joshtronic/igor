#!/usr/bin/env bun
import { writeFileSync } from 'node:fs';

await Bun.stdin.text();

writeFileSync('dark.txt', 'dark mode, by pi\n');

const build = {
  commit: 'feat: add dark.txt',
  pushbacks: [],
  summary: 'Added dark.txt.',
};

for (const event of [
  {
    type: 'turn_start',
  },
  {
    result: {
      details: build,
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
