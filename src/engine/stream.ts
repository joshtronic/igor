import { isRecord, parseJson } from '../json/index.ts';

export type Note = (note: string) => void;

export function streamEvents(
  lines: string[],
  note: Note,
): Record<string, unknown>[] {
  return lines.flatMap((line, i) => {
    if (line.trim() === '') {
      return [];
    }
    try {
      const parsed = parseJson(line, 'a stream line');
      return isRecord(parsed)
        ? [
            parsed,
          ]
        : [];
    } catch (error) {
      note(`igor: stream line ${i + 1} is not JSON: ${headline(error)}`);
      return [];
    }
  });
}

function headline(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
