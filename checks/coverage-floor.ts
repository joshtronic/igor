import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Floor = {
  functions: number;
  lines: number;
};

function floorOf(bunfig: string): Floor | undefined {
  const line = bunfig.match(/^coverageThreshold\s*=\s*\{([^}]*)\}/m)?.[1];
  if (line === undefined) {
    return undefined;
  }
  return {
    functions: floorValue(line, 'functions') * 100,
    lines: floorValue(line, 'lines') * 100,
  };
}

function floorValue(line: string, name: string): number {
  return Number(line.match(new RegExp(`${name}\\s*=\\s*([\\d.]+)`))?.[1] ?? 0);
}

function rowProblem(row: string, floor: Floor): string | undefined {
  const [file = '', funcs = '', lines = '', uncovered = ''] = row
    .split('|')
    .map((cell) => cell.trim());
  const where = uncovered === '' ? '' : ` (${uncovered})`;
  if (Number(lines) < floor.lines) {
    return `\`${file}\`: lines ${lines}%, under ${floor.lines}%${where}`;
  }
  return Number(funcs) < floor.functions
    ? `\`${file}\`: functions ${funcs}%, under ${floor.functions}%${where}`
    : undefined;
}

export function underFloor(out: string, bunfig: string): string[] {
  const floor = floorOf(bunfig);
  if (!floor) {
    return [];
  }
  return out
    .split('\n')
    .filter((row) => /^ \S+\s*\|\s*[\d.]+\s*\|\s*[\d.]+\s*\|/.test(row))
    .map((row) => rowProblem(row, floor))
    .filter((problem): problem is string => problem !== undefined);
}

export function floorNote(root: string, out: string): string {
  const file = join(root, 'bunfig.toml');
  const under = underFloor(
    out,
    existsSync(file) ? readFileSync(file, 'utf8') : '',
  );
  return under.length === 0
    ? ''
    : [
        'Under the coverage floor in bunfig.toml:',
        '',
        ...under.map((problem) => `- ${problem}`),
        '',
        '',
      ].join('\n');
}
