import { expect, test } from 'bun:test';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import type { Command } from './pi-source.ts';
import source from './pi-source.ts';

type Confirm = (question: string, diff: string) => Promise<boolean>;

function setup(): {
  apply: (answer: string, confirm: Confirm) => Promise<void>;
  errors: string[];
  repo: string;
  sent: string[];
  share: (path: string) => void;
} {
  const repo = scratchRepo();
  const sent: string[] = [];
  const errors: string[] = [];
  const commands = new Map<string, Command>();
  source({
    registerCommand: (name, command) => commands.set(name, command),
    sendUserMessage: (text) => sent.push(text),
  });
  function share(path: string): void {
    commands.get('source')?.handler(path, {
      cwd: repo,
      ui: {
        notify: (message) => errors.push(message),
      },
    });
  }
  async function apply(answer: string, confirm: Confirm): Promise<void> {
    await commands.get('apply')?.handler('', {
      cwd: repo,
      sessionManager: {
        getBranch: () => [
          {
            message: {
              content: [
                {
                  text: answer,
                  type: 'text',
                },
              ],
              role: 'assistant',
              stopReason: 'stop',
            },
          },
        ],
      },
      ui: {
        confirm,
        notify: (message) => errors.push(message),
      },
    });
  }
  return {
    apply,
    errors,
    repo,
    sent,
    share,
  };
}

test('source shares one exact committed path, never unstaged content', () => {
  const { errors, repo, sent, share } = setup();
  const file = join(repo, 'my file.ts');
  writeFileSync(file, 'original');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'initial');
  writeFileSync(file, 'secret');
  share('my file.ts');
  expect(errors).toEqual([]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('original');
  expect(sent[0]).not.toContain('secret');
  expect(sent[0]).toContain(git(repo, 'rev-parse', 'HEAD').trim());
});

test('source refuses unsafe requests without sending a message', () => {
  const { errors, repo, sent, share } = setup();
  symlinkSync('/etc/passwd', join(repo, 'link'));
  writeFileSync(join(repo, 'data'), 'a\0b');
  writeFileSync(join(repo, 'large'), 'a'.repeat(65_537));
  writeFileSync(join(repo, '.env'), 'secret');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'fixtures');
  for (const name of [
    '',
    'link',
    'data',
    'large',
    '.env',
    '*',
    'missing',
    '../README.md',
    '/etc/passwd',
    'HEAD:other',
  ]) {
    share(name);
  }
  expect(errors).toHaveLength(10);
  expect(sent).toEqual([]);
});

test('only an approved replacement changes the shared file', async () => {
  const { apply, repo, share } = setup();
  const file = join(repo, 'note.txt');
  writeFileSync(file, 'old\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'initial');
  const answer = '```text\nnew\n```';
  await apply(answer, async () => true);
  expect(readFileSync(file, 'utf8')).toBe('old\n');
  share('note.txt');
  await apply('not code', async () => true);
  await apply(answer, async () => false);
  expect(readFileSync(file, 'utf8')).toBe('old\n');
  await apply(answer, async (title, diff) => {
    expect(title).toContain('note.txt');
    expect(diff).toContain('-old\n+new');
    return true;
  });
  expect(readFileSync(file, 'utf8')).toBe('new\n');
  expect(git(repo, 'diff', '--cached')).toBe('');
});

test('a concurrent edit wins even after a diff is shown', async () => {
  const { apply, repo, share, errors } = setup();
  const file = join(repo, 'note.txt');
  writeFileSync(file, 'old\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'initial');
  share('note.txt');
  await apply('```\nnew\n```', async () => {
    writeFileSync(file, 'mine');
    return true;
  });
  expect(readFileSync(file, 'utf8')).toBe('mine');
  git(repo, 'add', '.');
  writeFileSync(file, 'old\n');
  await apply('```\nnew\n```', async () => true);
  expect(readFileSync(file, 'utf8')).toBe('old\n');
  expect(git(repo, 'show', ':note.txt').trim()).toBe('mine');
  expect(errors.at(-1)).toContain('changed');
});
