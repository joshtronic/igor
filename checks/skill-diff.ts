import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../src/errors/index.ts';
import { scratchDir } from './scratch.ts';

function refuse(reason: string): never {
  throw new IgorError('checks', reason);
}

function validName(name: string): void {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    refuse('invalid skill name');
  }
}

function hasDirectory(path: string): boolean {
  const stat = lstatSync(path, {
    throwIfNoEntry: false,
  });
  if (stat && !stat.isDirectory()) {
    refuse('expected directory without links');
  }
  return stat !== undefined;
}

type Bundle = Map<string, Buffer>;

function markdown(path: string, remaining: number): Buffer {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1) {
    refuse('links and special files are forbidden');
  }
  if (stat.mode & 0o111) {
    refuse('executable file');
  }
  if (stat.size > remaining) {
    refuse('skill exceeds one MiB');
  }
  return safeMarkdown(readFileSync(path));
}

export function safeMarkdown(data: Buffer): Buffer {
  const text = new TextDecoder('utf-8', {
    fatal: true,
    ignoreBOM: true,
  }).decode(data);
  if (/[\p{Cc}\p{Cf}]/u.test(text.replaceAll(/[\n\t]/g, ''))) {
    refuse('control character in Markdown');
  }
  return data;
}

function bundle(dir: string): Bundle {
  if (!hasDirectory(dir) || !readdirSync(dir).includes('SKILL.md')) {
    refuse('missing SKILL.md');
  }
  const files: Bundle = new Map();
  let remaining = 1_048_576;
  function visit(folder: string, depth: number): void {
    if (depth > 8) {
      refuse('too many nested directories');
    }
    for (const item of readdirSync(join(dir, folder), {
      withFileTypes: true,
    })) {
      if (!/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(item.name)) {
        refuse('unsafe file name');
      }
      const key = join(folder, item.name);
      if (item.isDirectory()) {
        visit(key, depth + 1);
        continue;
      }
      if (!key.endsWith('.md')) {
        refuse('only Markdown files are allowed');
      }
      const data = markdown(join(dir, key), remaining);
      remaining -= data.length;
      files.set(key, data);
    }
  }
  visit('', 0);
  return files;
}

function snapshot(dir: string, files: Bundle): void {
  mkdirSync(dir);
  for (const [key, data] of files) {
    mkdirSync(join(dir, key, '..'), {
      recursive: true,
    });
    writeFileSync(join(dir, key), data, {
      flag: 'wx',
    });
  }
}

function compare(cwd: string): string {
  const result = spawnSync(
    'git',
    [
      'diff',
      '--no-index',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--no-color',
      '--',
      'current',
      'candidate',
    ],
    {
      cwd,
      encoding: 'utf8',
      env: {
        GIT_CONFIG_NOSYSTEM: '1',
        HOME: cwd,
        PATH: process.env.PATH,
      },
      maxBuffer: 8_388_608,
    },
  );
  if (result.status !== 0 && result.status !== 1) {
    refuse('could not generate skill diff');
  }
  return result.stdout;
}

export function skillDiff(root: string, name: string, source: string): string {
  validName(name);
  const skills = join(root, 'skills');
  const current = join(skills, name);
  const files =
    hasDirectory(skills) && hasDirectory(current)
      ? bundle(current)
      : new Map<string, Buffer>();
  return compareBundles(files, bundle(source));
}

export function compareBundles(files: Bundle, incoming: Bundle): string {
  using cleanup = new DisposableStack();
  const dir = scratchDir(cleanup);
  snapshot(join(dir, 'current'), files);
  snapshot(join(dir, 'candidate'), incoming);
  return compare(dir);
}
