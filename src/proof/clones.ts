export type Token = {
  line: number;
  text: string;
};

export type Copy = {
  at: string;
  from: string;
};

const tokenPattern =
  /[A-Za-z_$][\w$]*|\d[\w.]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\S/g;

const windowSize = 50;

export function tokensOf(text: string): Token[] {
  return text.split('\n').flatMap((row, index) =>
    [
      ...row.matchAll(tokenPattern),
    ].map((found) => ({
      line: index + 1,
      text: found[0],
    })),
  );
}

type At = {
  file: string;
  line: number;
};

function keyAt(tokens: Token[], start: number): string {
  return tokens
    .slice(start, start + windowSize)
    .map((t) => t.text)
    .join('\u0000');
}

function windowsOf(files: Map<string, Token[]>): Map<string, At[]> {
  const seen = new Map<string, At[]>();
  for (const [file, tokens] of files) {
    for (let i = 0; i + windowSize <= tokens.length; i += 1) {
      const key = keyAt(tokens, i);
      seen.set(key, [
        ...(seen.get(key) ?? []),
        {
          file,
          line: tokens[i]?.line ?? 0,
        },
      ]);
    }
  }
  return seen;
}

function elsewhere(
  seen: Map<string, At[]>,
  key: string,
  here: At,
): At | undefined {
  return seen
    .get(key)
    ?.find((at) => at.file !== here.file || at.line !== here.line);
}

function copiesOf(
  file: string,
  tokens: Token[],
  lines: Set<number>,
  seen: Map<string, At[]>,
): Copy[] {
  const copies: Copy[] = [];
  let start = 0;
  while (start + windowSize <= tokens.length) {
    const line = tokens[start]?.line ?? 0;
    const here = {
      file,
      line,
    };
    const from = lines.has(line)
      ? elsewhere(seen, keyAt(tokens, start), here)
      : undefined;
    start += 1;
    if (from) {
      copies.push({
        at: `${file}:${line}`,
        from: `${from.file}:${from.line}`,
      });
      while ((seen.get(keyAt(tokens, start))?.length ?? 0) > 1) {
        start += 1;
      }
    }
  }
  return copies;
}

export function copiesIn(
  files: Map<string, string>,
  added: Map<string, number[]>,
): Copy[] {
  const tokens = new Map(
    [
      ...files,
    ].map(([file, text]) => [
      file,
      tokensOf(text),
    ]),
  );
  const seen = windowsOf(tokens);
  const copies = [
    ...added,
  ].flatMap(([file, lines]) =>
    copiesOf(file, tokens.get(file) ?? [], new Set(lines), seen),
  );
  const pairs = new Set(copies.map((c) => `${c.at} ${c.from}`));
  return copies.filter(
    (c) => !(pairs.has(`${c.from} ${c.at}`) && c.at > c.from),
  );
}
