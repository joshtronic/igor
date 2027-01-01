#!/usr/bin/env bun
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { isRecord, parseJson } from '../json/index.ts';

const [dir = '', ...args] = Bun.argv.slice(2);

const stdin = args.includes('--body-file') ? await Bun.stdin.text() : '';

appendFileSync(
  join(dir, 'calls.jsonl'),
  `${JSON.stringify({
    args,
    stdin,
    cwd: process.cwd(),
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

for (const [branch, value] of Object.entries(isRecord(saved) ? saved : {})) {
  prs[branch] = Number(value);
}

function urlOf(prNumber: number): string {
  return `https://github.com/someone/repo/pull/${prNumber}`;
}

function flag(name: string): string {
  return args[args.indexOf(name) + 1] ?? '';
}

function keyOf(branch: string): string {
  return `${process.cwd()} ${branch}`;
}

const [noun, verb] = args;

const key = noun === 'api' ? verb?.replaceAll('/', '-') : verb;

const scripted = join(dir, `${noun}-${key}.json`);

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
  const prNumber = prs[keyOf(flag('--head'))];
  const found =
    prNumber === undefined
      ? []
      : [
          {
            number: prNumber,
            url: urlOf(prNumber),
          },
        ];
  console.log(JSON.stringify(found));
}

if (verb === 'create') {
  const prNumber = Object.keys(prs).length + 1;
  prs[keyOf(flag('--head'))] = prNumber;
  writeFileSync(store, JSON.stringify(prs));
  console.log(urlOf(prNumber));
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
  const prNumber = Number(args[2]);
  const shelf = closedPrs();
  for (const [branch, open] of Object.entries(prs)) {
    if (open === prNumber) {
      shelf[branch] = prNumber;
      delete prs[branch];
    }
  }
  writeFileSync(store, JSON.stringify(prs));
  writeFileSync(shut, JSON.stringify(shelf));
}

if (verb === 'reopen') {
  const prNumber = Number(args[2]);
  for (const [branch, was] of Object.entries(closedPrs())) {
    if (was === prNumber) {
      prs[branch] = prNumber;
    }
  }
  writeFileSync(store, JSON.stringify(prs));
}

if (verb === 'edit') {
  console.log(urlOf(Number(args[2])));
}
