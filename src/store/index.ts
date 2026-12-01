import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseJson } from '../json/index.ts';
import { migrate } from './migrations.ts';

export type Project = { id: number; name: string; path: string };

export type Item = { id: number; projectId: number; createdAt: string };

export type Event = {
  id: number;
  createdAt: string;
  itemId: number;
  kind: string;
  data: unknown;
};

export type NewEvent = Omit<Event, 'id' | 'createdAt'>;

export type Store = {
  addProject: (p: { name: string; path: string }) => Project;
  projects: () => Project[];
  addItem: (projectId: number) => number;
  item: (id: number) => Item | null;
  items: () => Item[];
  append: (e: NewEvent) => Event;
  events: (filter?: { itemId?: number }) => Event[];
  close: () => void;
};

type EventRow = {
  id: number;
  created_at: string;
  item_id: number;
  kind: string;
  data: string;
};

type ItemRow = { id: number; project_id: number; created_at: string };

const toItem = (row: ItemRow): Item => ({
  id: row.id,
  projectId: row.project_id,
  createdAt: row.created_at,
});

const toEvent = (row: EventRow): Event => ({
  id: row.id,
  createdAt: row.created_at,
  itemId: row.item_id,
  kind: row.kind,
  data: parseJson(row.data, `event ${row.id} data`),
});

const one = <T>(row: T | null, what: string): T => {
  if (!row) throw new Error(`${what} returned no row`);
  return row;
};

export function openStore(dir: string): Store {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'igor.db'), { strict: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA busy_timeout = 5000');
  db.run('PRAGMA foreign_keys = ON');
  migrate(db);

  return {
    addProject: ({ name, path }) =>
      one(
        db
          .query<Project, { name: string; path: string }>(
            `INSERT INTO projects (name, path)
             VALUES (:name, :path)
             RETURNING *`,
          )
          .get({ name, path }),
        'addProject',
      ),

    projects: () =>
      db.query<Project, []>('SELECT * FROM projects ORDER BY id').all(),

    addItem: (projectId) =>
      one(
        db
          .query<{ id: number }, { project_id: number; created_at: string }>(
            `INSERT INTO items (project_id, created_at)
             VALUES (:project_id, :created_at)
             RETURNING id`,
          )
          .get({ project_id: projectId, created_at: new Date().toISOString() }),
        'addItem',
      ).id,

    item: (id) => {
      const row = db
        .query<ItemRow, { id: number }>('SELECT * FROM items WHERE id = :id')
        .get({ id });
      return row ? toItem(row) : null;
    },

    items: () =>
      db
        .query<ItemRow, []>('SELECT * FROM items ORDER BY id')
        .all()
        .map(toItem),

    append: (e) =>
      toEvent(
        one(
          db
            .query<EventRow, Omit<EventRow, 'id'>>(
              `INSERT INTO events (created_at, item_id, kind, data)
               VALUES (:created_at, :item_id, :kind, :data)
               RETURNING *`,
            )
            .get({
              created_at: new Date().toISOString(),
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
          ? db.query<EventRow, []>('SELECT * FROM events ORDER BY id').all()
          : db
              .query<EventRow, { item_id: number }>(
                `SELECT * FROM events
                 WHERE item_id = :item_id
                 ORDER BY id`,
              )
              .all({ item_id: filter.itemId });
      return rows.map(toEvent);
    },

    close: () => db.close(),
  };
}
