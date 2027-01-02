import { IgorError } from '../src/errors/index.ts';
import { compareBundles, safeMarkdown } from './skill-diff.ts';
import type sources from './skill-sources.json';

type Source = (typeof sources)[number];

type RequestFile = (url: string) => Promise<Response>;

const revision = /^[0-9a-f]{40}$/;

function isPath(file: string): boolean {
  return (
    file.endsWith('.md')
    && file
      .split('/')
      .every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))
  );
}

function validate(source: Source): void {
  if (
    !/^[\w-]+\/[\w-]+$/.test(source.repo)
    || !/^[\w-]+$/.test(source.branch)
    || !revision.test(source.revision)
    || !source.files.length
    || !source.files.every(isPath)
  ) {
    throw new IgorError('checks', 'invalid upstream source');
  }
}

async function read(response: Response): Promise<Buffer> {
  if (response.status !== 200 || !response.body) {
    throw new IgorError('checks', `upstream HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      return Buffer.concat(chunks);
    }
    total += value.length;
    if (total > 1_048_576) {
      await reader.cancel();
      throw new IgorError('checks', 'upstream file exceeds one MiB');
    }
    chunks.push(value);
  }
}

async function snapshot(
  source: Source,
  sha: string,
  request: RequestFile,
): Promise<Map<string, Buffer>> {
  const { repo } = source;
  const files = new Map<string, Buffer>();
  for (const path of source.files) {
    const url = `https://raw.githubusercontent.com/${repo}/${sha}/${path}`;
    const response = await request(url);
    if (response.status === 404 && sha !== source.revision) {
      continue;
    }
    files.set(path, safeMarkdown(await read(response)));
  }
  return files;
}

export async function upstreamDiff(
  source: Source,
  request: RequestFile,
): Promise<string> {
  validate(source);
  const { repo, branch } = source;
  const url = `https://api.github.com/repos/${repo}/commits/${branch}`;
  const sha = (await read(await request(url))).toString().trim();
  if (!revision.test(sha)) {
    throw new IgorError('checks', 'invalid upstream revision');
  }
  const header = `${repo} ${source.revision} -> ${sha}\n`;
  if (sha === source.revision) {
    return `${header}No changes.\n`;
  }
  const previous = await snapshot(source, source.revision, request);
  const latest = await snapshot(source, sha, request);
  return header + (compareBundles(previous, latest) || 'No changes.\n');
}
