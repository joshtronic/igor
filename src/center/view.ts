export type Section = 'inbox' | 'running' | 'all' | 'score';

export const sections: Section[] = ['inbox', 'running', 'all', 'score'];

export type Row = {
  age: string;
  id: number;
  isRunning: boolean;
  isStuck: boolean;
  isWaitingOnOperator: boolean;
  project: string;
  step: string;
  tier: string;
};

export type View = {
  cursor: number;
  filter: string;
  instance: string;
  rows: Row[];
  section: Section;
  stats: string;
  detail?: number;
  message?: string;
  prompt?: { label: string; text: string };
};

export function isForOperator(row: Row): boolean {
  return row.isWaitingOnOperator || row.isStuck;
}

function isInSection(row: Row, section: Section): boolean {
  if (section === 'inbox') {
    return isForOperator(row);
  }
  if (section === 'running') {
    return row.isRunning;
  }
  return section === 'all';
}

export function visibleRows(view: View): Row[] {
  return view.rows.filter(
    (r) => isInSection(r, view.section) && r.project.includes(view.filter),
  );
}
