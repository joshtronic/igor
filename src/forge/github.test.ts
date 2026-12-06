import { expect, test } from 'bun:test';
import { fakeGh, scratchRepo } from '../testing/index.ts';
import { openPr } from './index.ts';

const request = {
  base: 'main',
  body: 'The body.',
  branch: 'igor/1-add-a-dark-mode',
  title: 'Add a dark mode',
};

test('a branch with no PR gets one, from the body on stdin', () => {
  const gh = fakeGh();
  expect(openPr(gh.bin, scratchRepo(), request)).toEqual({
    number: 1,
    ok: true,
    url: 'https://github.com/someone/repo/pull/1',
  });
  const [list, create] = gh.calls();
  expect(list?.args).toEqual([
    'pr',
    'list',
    '--head',
    'igor/1-add-a-dark-mode',
    '--state',
    'open',
    '--json',
    'number,url',
  ]);
  expect(create?.stdin).toBe('The body.');
});

test('a branch with an open PR has its body updated, not a second PR', () => {
  const gh = fakeGh();
  const repo = scratchRepo();
  openPr(gh.bin, repo, request);
  expect(
    openPr(gh.bin, repo, {
      ...request,
      body: 'Round two.',
    }),
  ).toEqual({
    number: 1,
    ok: true,
    url: 'https://github.com/someone/repo/pull/1',
  });
  const edit = gh.calls().at(-1);
  expect(edit?.args).toEqual([
    'pr',
    'edit',
    '1',
    '--body-file',
    '-',
  ]);
  expect(edit?.stdin).toBe('Round two.');
});

test('gh failing is ok: false, with what gh said', () => {
  const gh = fakeGh();
  gh.fail('HTTP 401: Bad credentials');
  expect(openPr(gh.bin, scratchRepo(), request)).toEqual({
    ok: false,
    out: 'HTTP 401: Bad credentials',
  });
});

test('a gh that cannot be run is ok: false, naming it', () => {
  const result = openPr('/nowhere/gh', scratchRepo(), request);
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).toContain('/nowhere/gh');
});
