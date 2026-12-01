import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { migrate } from './migrations.ts';

export type Project = {
  id: number;
  name: string;
  path: string;
};

export type Event = {
  seq: number;
  at: string;
  projectId: number;
  itemId: number;
  kind: string;
  data: unknown;
};

export type NewEvent = Omit<Event, 'seq' | 'at'>;

export type Store = {
  addProject: (p: { name: string; path: string }) => Project;
  projects: () => Project[];
  addItem: (projectId: number) => number;
  append: (e: NewEvent) => Event;
  events: (filter?: { itemId?: number }) => Event[];
  close: () => void;
};

type EventRow = {
  seq: number;
  at: string;
  project_id: number;
  item_id: number;
  kind: string;
  data: string;
};

const toEvent = (row: EventRow): Event => ({
  seq: row.seq,
  at: row.at,
  projectId: row.project_id,
  itemId: row.item_id,
  kind: row.kind,
  data: parseJson(row.data, `event ${row.seq} data`),
});

const one = <T>(row: T | null, what: string): T => {
  if (!row) throw new Error(`${what} returned no row`);
  return row;
};

export function openStore(dir: string): Store {
  mkdirSync(dir, {
    recursive: true,
  });
  const db = new Database(join(dir, 'igor.db'), {
    strict: true,
  });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA busy_timeout = 5000');
  db.run('PRAGMA foreign_keys = ON');
  migrate(db);

  return {
    addProject: ({ name, path }) =>
      one(
        db
          .query<
            Project,
            {
              name: string;
              path: string;
            }
          >(
            `INSERT INTO projects (name, path)
             VALUES (:name, :path)
             RETURNING *`,
          )
          .get({
            name,
            path,
          }),
        'addProject',
      ),

    projects: () =>
      db.query<Project, []>('SELECT * FROM projects ORDER BY id').all(),

    addItem: (projectId) =>
      one(
        db
          .query<
            {
              id: number;
            },
            {
              project_id: number;
              created_at: string;
            }
          >(
            `INSERT INTO items (project_id, created_at)
             VALUES (:project_id, :created_at)
             RETURNING id`,
          )
          .get({
            project_id: projectId,
            created_at: new Date().toISOString(),
          }),
        'addItem',
      ).id,

    append: (e) =>
      toEvent(
        one(
          db
            .query<
              EventRow,
              {
                at: string;
                project_id: number;
                item_id: number;
                kind: string;
                data: string;
              }
            >(
              `INSERT INTO events (at, project_id, item_id, kind, data)
               VALUES (:at, :project_id, :item_id, :kind, :data)
               RETURNING *`,
            )
            .get({
              at: new Date().toISOString(),
              project_id: e.projectId,
              item_id: e.itemId,
              kind: e.kind,
              data: JSON.stringify(e.data),
            }),
          'append',
        ),
      ),

    events: (filter = {}) => {
      const rows =
        filter.itemId === undefined
          ? db.query<EventRow, []>('SELECT * FROM events ORDER BY seq').all()
          : db
              .query<
                EventRow,
                {
                  item_id: number;
                }
              >(
                `SELECT * FROM events
                 WHERE item_id = :item_id
                 ORDER BY seq`,
              )
              .all({
                item_id: filter.itemId,
              });
      return rows.map(toEvent);
    },

    close: () => db.close(),
  };
}
