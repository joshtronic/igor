export type Style =
  | 'accent'
  | 'blue'
  | 'bold'
  | 'dim'
  | 'green'
  | 'grey'
  | 'red'
  | 'yellow';

export type Span = {
  text: string;
  bare?: string;
  style?: Style;
};

export type Line = Span[];

const codes: Record<Style, string> = {
  accent: '1;35',
  blue: '34',
  bold: '1',
  dim: '2',
  green: '32',
  grey: '90',
  red: '31',
  yellow: '33',
};

export function span(text: string, style?: Style, bare?: string): Span {
  return {
    bare,
    style,
    text,
  };
}

function cut(piece: Span, length: number): Span {
  return {
    ...piece,
    bare: piece.bare?.slice(0, length),
    text: piece.text.slice(0, length),
  };
}

function lengthOf(line: Line): number {
  return line.reduce((sum, s) => sum + s.text.length, 0);
}

export function fit(line: Line, width: number): Line {
  const out: Line = [];
  let used = 0;
  const total = lengthOf(line);
  const room = total > width ? width - 1 : width;
  for (const piece of line) {
    const left = room - used;
    if (left <= 0) {
      break;
    }
    out.push(piece.text.length > left ? cut(piece, left) : piece);
    used += Math.min(piece.text.length, left);
  }
  if (total > width) {
    out.push(span('…', 'dim'));
    used += 1;
  }
  return [
    ...out,
    span(' '.repeat(Math.max(0, width - used))),
  ];
}

export function paint(line: Line, isColored: boolean): string {
  return line
    .map((s) => {
      if (!isColored) {
        return s.bare ?? s.text;
      }
      return s.style ? `\x1b[${codes[s.style]}m${s.text}\x1b[0m` : s.text;
    })
    .join('');
}

export function plain(line: Line): string {
  return paint(line, false);
}

export function spread(left: Line, right: Line, width: number): Line {
  const used = lengthOf(left) + lengthOf(right);
  if (used >= width) {
    return fit(left, width);
  }
  return [
    ...left,
    span(' '.repeat(width - used)),
    ...right,
  ];
}

export function pinned(left: Line, right: Line, width: number): Line {
  const room = width - lengthOf(right) - 1;
  if (lengthOf(left) + lengthOf(right) < width || room <= 0) {
    return spread(left, right, width);
  }
  return [
    ...fit(left, room),
    span(' '),
    ...right,
  ];
}
