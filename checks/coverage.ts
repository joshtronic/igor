import { IgorError } from '../src/errors/index.ts';
import { parseJson } from '../src/json/index.ts';
import type { Report } from './files.ts';

const tolerance = 0.5;

type Files = {
  baseline: string;
  lcov: string;
};

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function total(lcov: string, field: 'LF' | 'LH'): number {
  return [
    ...lcov.matchAll(new RegExp(`^${field}:(\\d+)$`, 'gm')),
  ].reduce((sum, match) => sum + Number(match[1]), 0);
}

export function linesCovered(lcov: string): number {
  const found = total(lcov, 'LF');
  if (found === 0) {
    throw new IgorError('checks', 'no coverage in the lcov report');
  }
  return round((total(lcov, 'LH') / found) * 100);
}

export function drift(current: number, base: number): string | undefined {
  const change = round(current - base);
  if (change < -tolerance) {
    return `line coverage fell from ${base}% to ${current}%`;
  }
  if (change > tolerance) {
    const fix = 'run bun run coverage --update';
    return `line coverage rose from ${base}% to ${current}%; ${fix}`;
  }
  return undefined;
}

async function readBaseline(file: string): Promise<number> {
  const json = parseJson(await Bun.file(file).text(), 'coverage baseline');
  const lines =
    typeof json === 'object' && json !== null && 'lines' in json
      ? json.lines
      : undefined;
  if (typeof lines !== 'number') {
    throw new IgorError('checks', 'coverage baseline needs a lines number');
  }
  return lines;
}

export async function coverageReport(
  files: Files,
  update: boolean,
): Promise<Report> {
  const current = linesCovered(await Bun.file(files.lcov).text());
  if (update) {
    await Bun.write(files.baseline, `{ "lines": ${current} }\n`);
    return {
      code: 0,
      stderr: [],
      stdout: [
        `baseline is now ${current}%`,
      ],
    };
  }
  const base = await readBaseline(files.baseline);
  const problem = drift(current, base);
  return {
    code: problem ? 1 : 0,
    stderr: problem
      ? [
          problem,
        ]
      : [],
    stdout: [
      `line coverage ${current}% (baseline ${base}%)`,
    ],
  };
}
