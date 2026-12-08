#!/usr/bin/env bun
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../../json/index.ts';

const [dir = '', ...args] = Bun.argv.slice(2);

const stdin = args.includes('--body-file') ? await Bun.stdin.text() : '';

appendFileSync(
  join(dir, 'calls.jsonl'),
  `${JSON.stringify({
    args,
    stdin,
  })}\n`,
);

const failure = join(dir, 'fail');

if (existsSync(failure)) {
  console.error(readFileSync(failure, 'utf8').trim());
  process.exit(1);
}

const store = join(dir, 'prs.json');

const prs: Record<string, number> = {};

const saved = existsSync(store)
  ? parseJson(readFileSync(store, 'utf8'), store)
  : {};

for (const [branch, n] of Object.entries(isRecord(saved) ? saved : {})) {
  prs[branch] = Number(n);
}

function urlOf(n: number): string {
  return `https://github.com/someone/repo/pull/${n}`;
}

function flag(name: string): string {
  return args[args.indexOf(name) + 1] ?? '';
}

const [noun, verb] = args;

const scripted = join(dir, `${noun}-${verb}.json`);

if (existsSync(scripted)) {
  const reply = parseJson(readFileSync(scripted, 'utf8'), scripted);
  const out = isRecord(reply) ? String(reply.out ?? '') : '';
  const code = isRecord(reply) ? Number(reply.code ?? 0) : 0;
  (code === 0 ? console.log : console.error)(out);
  process.exit(code);
}

if (noun === 'repo' && verb === 'view') {
  console.log(
    JSON.stringify({
      mergeCommitAllowed: true,
      rebaseMergeAllowed: true,
      squashMergeAllowed: true,
    }),
  );
  process.exit(0);
}

if (noun !== 'pr') {
  console.error(`fake gh: unknown command ${args.join(' ')}`);
  process.exit(2);
}

if (verb === 'checks') {
  console.log(
    JSON.stringify([
      {
        bucket: 'pass',
        name: 'check',
      },
    ]),
  );
}

if (verb === 'view') {
  console.log(
    JSON.stringify({
      mergeCommit: {
        oid: 'f00dfeed00000000000000000000000000000000',
      },
      state: 'MERGED',
    }),
  );
}

if (verb === 'list') {
  const n = prs[flag('--head')];
  const found =
    n === undefined
      ? []
      : [
          {
            number: n,
            url: urlOf(n),
          },
        ];
  console.log(JSON.stringify(found));
}

if (verb === 'create') {
  const n = Object.keys(prs).length + 1;
  prs[flag('--head')] = n;
  writeFileSync(store, JSON.stringify(prs));
  console.log(urlOf(n));
}

const shut = join(dir, 'closed.json');

function closedPrs(): Record<string, number> {
  const saved = existsSync(shut)
    ? parseJson(readFileSync(shut, 'utf8'), shut)
    : {};
  return Object.fromEntries(
    Object.entries(isRecord(saved) ? saved : {}).map(([b, n]) => [
      b,
      Number(n),
    ]),
  );
}

if (verb === 'close') {
  const n = Number(args[2]);
  const shelf = closedPrs();
  for (const [branch, open] of Object.entries(prs)) {
    if (open === n) {
      shelf[branch] = n;
      delete prs[branch];
    }
  }
  writeFileSync(store, JSON.stringify(prs));
  writeFileSync(shut, JSON.stringify(shelf));
}

if (verb === 'reopen') {
  const n = Number(args[2]);
  for (const [branch, was] of Object.entries(closedPrs())) {
    if (was === n) {
      prs[branch] = n;
    }
  }
  writeFileSync(store, JSON.stringify(prs));
}

if (verb === 'edit') {
  console.log(urlOf(Number(args[2])));
}
