export type Part = {
  id: string;
  label: string;
  summary: string;
  text: string;
};

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function listCount(text: string): number {
  return text.split('\n').filter((l) => l.startsWith('- ')).length;
}

export function counted(text: string): string {
  const count = listCount(text);
  return count === 0 ? 'none' : String(count);
}

export function callerSummary(text: string): string {
  const exports = listCount(text);
  if (exports === 0) {
    return 'none';
  }
  const sites = (text.match(/`[^`\n]+:\d+`/g) ?? []).length;
  const where = `${plural(sites, 'caller')} outside the diff`;
  return `${plural(exports, 'export')}, ${where}`;
}

export function anchored(part: Part): string {
  return `<a name="evidence-${part.id}"></a>\n\n${part.text}`;
}

export function overview(parts: Part[]): string {
  const rows = parts.map(
    (p) => `| [${p.label}](#evidence-${p.id}) | ${p.summary} |`,
  );
  return [
    '| Section | Result |',
    '| --- | --- |',
    ...rows,
  ].join('\n');
}
