import type { Database } from 'bun:sqlite';
import { IgorError } from '../errors/index.ts';
import initial from './migrations/001-initial.sql' with { type: 'text' };
import groups from './migrations/002-groups.sql' with { type: 'text' };

const migrations = [
  initial,
  groups,
];

export function migrate(db: Database): void {
  const row = db
    .query<
      {
        user_version: number;
      },
      []
    >('PRAGMA user_version')
    .get();
  const current = row?.user_version ?? 0;
  if (current > migrations.length) {
    throw new IgorError(
      'store',
      `igor.db is schema ${current}; this igor knows ${migrations.length}`,
    );
  }
  migrations.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.run(sql);
      db.run(`PRAGMA user_version = ${current + i + 1}`);
    })();
  });
}
