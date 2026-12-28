#!/usr/bin/env bun
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';

await Bun.sleep(Number(process.env.IGOR_FAKE_DELAY ?? 0));

const args = Bun.argv.slice(2);

const promptFile = args[args.indexOf('--append-system-prompt-file') + 1];

const prompt = readFileSync(promptFile ?? '', 'utf8');

const context = await Bun.stdin.text();

const isBuild = prompt.startsWith('This run builds');

const isReview = prompt.startsWith('This run reviews');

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

if (isBuild) {
  writeFileSync('dark.txt', `dark mode, round ${opened.length + 1}\n`);
}

const recorded = join(import.meta.dir, '../engine/fixtures/success.jsonl');

for (const line of readFileSync(recorded, 'utf8').split('\n')) {
  const event = line ? parseJson(line, 'a recorded line') : undefined;
  if (isRecord(event)) {
    const out =
      event.type === 'result'
        ? {
            ...event,
            structured_output: isReview
              ? {
                  grade: 'A',
                  notes: [],
                }
              : isBuild
                ? build
                : spec,
          }
        : event;
    console.log(JSON.stringify(out));
  }
}
