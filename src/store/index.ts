import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { parseJson } from '../json/index.ts';
import { migrate } from './migrations.ts';

export type Project = { id: number; name: string; path: string };

export type Item = { id: number; projectId: number; createdAt: string };

export type Event = {
  id: number;
  createdAt: string;
  itemId: number;
  type: string;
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

type ProjectRow = { project_id: number; name: string; path: string };

function toProject(row: ProjectRow): Project {
  return { id: row.project_id, name: row.name, path: row.path };
}

type EventRow = {
  event_id: number;
  created_at: string;
  item_id: number;
  type: string;
  data: string;
};

type ItemRow = { item_id: number; project_id: number; created_at: string };

function toItem(row: ItemRow): Item {
  return {
    id: row.item_id,
    projectId: row.project_id,
    createdAt: row.created_at,
  };
}

function toEvent(row: EventRow): Event {
  return {
    id: row.event_id,
    createdAt: row.created_at,
    itemId: row.item_id,
    type: row.type,
    data: parseJson(row.data, `event ${row.event_id} data`),
  };
}

function one<T>(row: T | null, what: string): T {
  if (!row) {
    throw new IgorError('store', `${what} returned no row`);
  }

  return row;
}

export function openStore(dir: string): Store {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'igor.db'), { strict: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA busy_timeout = 5000');
  db.run('PRAGMA foreign_keys = ON');
  migrate(db);

  return {
    addProject: ({ name, path }) =>
      toProject(
        one(
          db
            .query<ProjectRow, { name: string; path: string }>(
              `INSERT INTO projects (name, path)
               VALUES (:name, :path)
               RETURNING *`,
            )
            .get({ name, path }),
          'addProject',
        ),
      ),

    projects: () =>
      db
        .query<ProjectRow, []>('SELECT * FROM projects ORDER BY project_id')
        .all()
        .map(toProject),

    addItem: (projectId) =>
      one(
        db
          .query<ItemRow, { project_id: number; created_at: string }>(
            `INSERT INTO items (project_id, created_at)
             VALUES (:project_id, :created_at)
             RETURNING *`,
          )
          .get({ project_id: projectId, created_at: new Date().toISOString() }),
        'addItem',
      ).item_id,

    item: (id) => {
      const row = db
        .query<ItemRow, { item_id: number }>(
          'SELECT * FROM items WHERE item_id = :item_id',
        )
        .get({ item_id: id });
      return row ? toItem(row) : null;
    },

    items: () =>
      db
        .query<ItemRow, []>('SELECT * FROM items ORDER BY item_id')
        .all()
        .map(toItem),

    append: (e) =>
      toEvent(
        one(
          db
            .query<EventRow, Omit<EventRow, 'event_id'>>(
              `INSERT INTO events (created_at, item_id, type, data)
               VALUES (:created_at, :item_id, :type, :data)
               RETURNING *`,
            )
            .get({
              created_at: new Date().toISOString(),
              item_id: e.itemId,
              type: e.type,
              data: JSON.stringify(e.data),
            }),
          'append',
        ),
      ),

    events: (filter = {}) => {
      const rows =
        filter.itemId === undefined
          ? db
              .query<EventRow, []>('SELECT * FROM events ORDER BY event_id')
              .all()
          : db
              .query<EventRow, { item_id: number }>(
                `SELECT * FROM events
                 WHERE item_id = :item_id
                 ORDER BY event_id`,
              )
              .all({ item_id: filter.itemId });
      return rows.map(toEvent);
    },

    close: () => db.close(),
  };
}
