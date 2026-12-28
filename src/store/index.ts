import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import { parseJson } from '../json/index.ts';
import { migrate } from './migrations.ts';

export type Project = {
  id: number;
  name: string;
  path: string;
  leadId?: number;
};

export type Item = {
  createdAt: string;
  id: number;
  projectId: number;
};

export type Event = {
  createdAt: string;
  data: unknown;
  id: number;
  itemId: number;
  type: string;
};

export type NewEvent = Omit<Event, 'createdAt' | 'id'>;

type NewProject = {
  name: string;
  path: string;
};

type EventFilter = {
  itemId?: number;
};

export type Store = {
  addItem: (projectId: number) => number;
  addProject: (project: NewProject) => Project;
  append: (event: NewEvent) => Event;
  close: () => void;
  events: (filter?: EventFilter) => Event[];
  item: (id: number) => Item | null;
  items: () => Item[];
  joinGroup: (projectId: number, leadId: number) => void;
  projects: () => Project[];
  transaction: <T>(fn: () => T) => T;
};

type ProjectRow = {
  lead_id: number | null;
  name: string;
  path: string;
  project_id: number;
};

type ItemRow = {
  created_at: string;
  item_id: number;
  project_id: number;
};

type EventRow = {
  created_at: string;
  data: string;
  event_id: number;
  item_id: number;
  type: string;
};

function toProject(row: ProjectRow): Project {
  return {
    id: row.project_id,
    name: row.name,
    path: row.path,
    ...(row.lead_id === null
      ? {}
      : {
          leadId: row.lead_id,
        }),
  };
}

function toItem(row: ItemRow): Item {
  return {
    createdAt: row.created_at,
    id: row.item_id,
    projectId: row.project_id,
  };
}

function toEvent(row: EventRow): Event {
  return {
    createdAt: row.created_at,
    data: parseJson(row.data, `event ${row.event_id} data`),
    id: row.event_id,
    itemId: row.item_id,
    type: row.type,
  };
}

function one<T>(row: T | null, what: string): T {
  if (!row) {
    throw new IgorError('store', `${what} returned no row`);
  }
  return row;
}

function addProject(db: Database, project: NewProject): Project {
  const row = db
    .query<ProjectRow, NewProject>(
      `INSERT INTO projects (name, path)
       VALUES (:name, :path)
       RETURNING *`,
    )
    .get({
      name: project.name,
      path: project.path,
    });
  return toProject(one(row, 'addProject'));
}

function joinGroup(db: Database, projectId: number, leadId: number): void {
  db.query<
    never,
    {
      lead_id: number;
      project_id: number;
    }
  >(
    'UPDATE projects SET lead_id = :lead_id WHERE project_id = :project_id',
  ).run({
    lead_id: leadId,
    project_id: projectId,
  });
}

function projects(db: Database): Project[] {
  return db
    .query<ProjectRow, []>('SELECT * FROM projects ORDER BY project_id')
    .all()
    .map(toProject);
}

function addItem(db: Database, projectId: number): number {
  const row = db
    .query<ItemRow, Omit<ItemRow, 'item_id'>>(
      `INSERT INTO items (project_id, created_at)
       VALUES (:project_id, :created_at)
       RETURNING *`,
    )
    .get({
      created_at: new Date().toISOString(),
      project_id: projectId,
    });
  return one(row, 'addItem').item_id;
}

function item(db: Database, id: number): Item | null {
  const row = db
    .query<
      ItemRow,
      {
        item_id: number;
      }
    >('SELECT * FROM items WHERE item_id = :item_id')
    .get({
      item_id: id,
    });
  return row ? toItem(row) : null;
}

function items(db: Database): Item[] {
  return db
    .query<ItemRow, []>('SELECT * FROM items ORDER BY item_id')
    .all()
    .map(toItem);
}

function append(db: Database, event: NewEvent): Event {
  const row = db
    .query<EventRow, Omit<EventRow, 'event_id'>>(
      `INSERT INTO events (created_at, item_id, type, data)
       VALUES (:created_at, :item_id, :type, :data)
       RETURNING *`,
    )
    .get({
      created_at: new Date().toISOString(),
      data: JSON.stringify(event.data),
      item_id: event.itemId,
      type: event.type,
    });
  return toEvent(one(row, 'append'));
}

function events(db: Database, filter: EventFilter): Event[] {
  if (filter.itemId === undefined) {
    return db
      .query<EventRow, []>('SELECT * FROM events ORDER BY event_id')
      .all()
      .map(toEvent);
  }
  return db
    .query<
      EventRow,
      {
        item_id: number;
      }
    >(
      `SELECT * FROM events
       WHERE item_id = :item_id
       ORDER BY event_id`,
    )
    .all({
      item_id: filter.itemId,
    })
    .map(toEvent);
}

function openDatabase(dir: string, busyMs: number): Database {
  mkdirSync(dir, {
    recursive: true,
  });
  const db = new Database(join(dir, 'igor.db'), {
    strict: true,
  });
  db.run('PRAGMA journal_mode = WAL');
  db.run(`PRAGMA busy_timeout = ${busyMs}`);
  db.run('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

export function openStore(dir: string, busyMs = 5_000): Store {
  const db = openDatabase(dir, busyMs);
  return {
    addItem: (projectId) => addItem(db, projectId),
    addProject: (project) => addProject(db, project),
    append: (event) => append(db, event),
    close: () => db.close(),
    events: (filter = {}) => events(db, filter),
    item: (id) => item(db, id),
    items: () => items(db),
    joinGroup: (projectId, leadId) => joinGroup(db, projectId, leadId),
    projects: () => projects(db),
    transaction: (fn) => db.transaction(fn).immediate(),
  };
}
