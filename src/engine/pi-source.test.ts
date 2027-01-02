import { expect, test } from 'bun:test';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, scratchRepo } from '../testing/index.ts';
import type { Command } from './pi-source.ts';
import source from './pi-source.ts';

function setup(): {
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
  return {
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
