import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IgorError } from '../errors/index.ts';
import type { NewEvent, Project, Store } from './index.ts';
import { openStore } from './index.ts';

let dir: string;

let store: Store;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'igor-store-'));
  store = openStore(dir);
});

afterEach(async () => {
  store.close();
  await rm(dir, {
    force: true,
    recursive: true,
  });
});

function createProject(path = '/repos/igor'): Project {
  return store.addProject({
    path,
    name: 'igor',
  });
}

function event(itemId: number, data: unknown = {}): NewEvent {
  return {
    data,
    itemId,
    type: 'test.event',
  };
}

function raw(fn: (db: Database) => void): void {
  store.close();
  using cleanup = new DisposableStack();
  const db = new Database(join(dir, 'igor.db'));
  cleanup.defer(() => db.close());
  fn(db);
}

test('opening a new folder creates igor.db', async () => {
  expect(await Bun.file(join(dir, 'igor.db')).exists()).toBe(true);
});

test('reopening keeps the data', () => {
  const project = createProject();
  store.append(event(store.addItem(project.id)));
  store.close();
  store = openStore(dir);
  expect(store.projects().map((x) => x.name)).toEqual([
    'igor',
  ]);
  expect(store.events()).toHaveLength(1);
});

test('append returns an increasing id and an ISO time', () => {
  const project = createProject();
  const item = store.addItem(project.id);
  const first = store.append(event(item));
  const second = store.append(event(item));
  expect(second.id).toBeGreaterThan(first.id);
  expect(new Date(first.createdAt).toISOString()).toBe(first.createdAt);
});

test('events for one item come back in order', () => {
  const project = createProject();
  const one = store.addItem(project.id);
  const two = store.addItem(project.id);
  store.append(
    event(one, {
      n: 1,
    }),
  );
  store.append(
    event(two, {
      n: 2,
    }),
  );
  store.append(
    event(two, {
      n: 3,
    }),
  );
  const found = store.events({
    itemId: two,
  });
  expect(found.map((e) => e.data)).toEqual([
    {
      n: 2,
    },
    {
      n: 3,
    },
  ]);
});

test('data round-trips a nested object and a 300KB string', () => {
  const project = createProject();
  const big = 'x'.repeat(300_000);
  const data = {
    big,
    nested: {
      list: [
        1,
        'two',
        null,
      ],
    },
  };
  store.append(event(store.addItem(project.id), data));
  expect(store.events()[0]?.data).toEqual(data);
});

test('an event for an unknown item is refused', () => {
  expect(() => store.append(event(999))).toThrow();
});

test('the store has no way to change or remove history', () => {
  const names = Object.keys(store).filter((k) =>
    /update|delete|remove|edit/i.test(k),
  );
  expect(names).toEqual([]);
});

test('the database refuses to change or remove events and items', () => {
  const project = createProject();
  store.append(event(store.addItem(project.id)));
  raw((db) => {
    expect(() => db.run("UPDATE events SET type = 'x'")).toThrow();
    expect(() => db.run('DELETE FROM events')).toThrow();
    expect(() => db.run('UPDATE items SET project_id = 2')).toThrow();
    expect(() => db.run('DELETE FROM items')).toThrow();
  });
  store = openStore(dir);
  expect(store.events()).toHaveLength(1);
});

test('a second project with the same path is refused', () => {
  createProject();
  expect(() => createProject()).toThrow();
});

test('an item knows its project', () => {
  const created = createProject('/repos/a');
  const id = store.addItem(created.id);
  expect(store.item(id)).toEqual({
    id,
    createdAt: expect.any(String),
    projectId: created.id,
  });
  expect(store.item(999)).toBeNull();
  expect(store.items().map((i) => i.id)).toEqual([
    id,
  ]);
});

test('item ids are one counter across all projects', () => {
  const first = createProject('/repos/a');
  const second = createProject('/repos/b');
  expect(store.addItem(first.id)).toBe(1);
  expect(store.addItem(second.id)).toBe(2);
  store.close();
  store = openStore(dir);
  expect(store.addItem(first.id)).toBe(3);
});

test('an item for an unknown project is refused', () => {
  expect(() => store.addItem(42)).toThrow();
});

test('a database from a newer igor is refused', () => {
  raw((db) => db.run('PRAGMA user_version = 99'));
  expect(() => openStore(dir)).toThrow(/schema 99/);
  store = openStore(join(dir, 'fresh'));
});

test('an event with unreadable data says which event', () => {
  const project = createProject();
  const item = store.addItem(project.id);
  raw((db) =>
    db.run(
      `INSERT INTO events (created_at, item_id, type, data)
       VALUES ('2026-01-01T00:00:00.000Z', ${item}, 'x', '{nope')`,
    ),
  );
  store = openStore(dir);
  expect(() => store.events()).toThrow(
    /^\[json\] event \d+ data is not valid JSON/,
  );
});

test('every table names its primary key after itself', () => {
  raw((db) => {
    const tables = db
      .query<
        {
          name: string;
        },
        []
      >(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
      )
      .all();
    for (const { name } of tables) {
      const pk = db
        .query<
          {
            name: string;
            pk: number;
          },
          []
        >(`PRAGMA table_info(${name})`)
        .all()
        .filter((c) => c.pk > 0)
        .map((c) => c.name);
      const own = `${name.replace(/s$/, '')}_id`;
      expect({
        name,
        pk,
      }).toEqual({
        name,
        pk: [
          own,
        ],
      });
    }
  });
  store = openStore(dir);
});

test('times must be exact UTC ISO timestamps', () => {
  const project = createProject();
  const item = store.addItem(project.id);
  raw((db) => {
    for (const bad of [
      'yesterday',
      '2026-11-30',
      '2026-13-01T00:00:00.000Z',
    ]) {
      expect(() =>
        db.run(
          `INSERT INTO events (created_at, item_id, type, data)
           VALUES ('${bad}', ${item}, 'x', '{}')`,
        ),
      ).toThrow();
      expect(() =>
        db.run(
          `INSERT INTO items (project_id, created_at)
           VALUES (${project.id}, '${bad}')`,
        ),
      ).toThrow();
    }
  });
  store = openStore(dir);
});

test('a transaction returns what its function returns', () => {
  expect(store.transaction(() => createProject().id)).toBe(1);
});

test('a failed transaction leaves nothing behind', () => {
  const { id } = createProject();
  expect(() =>
    store.transaction(() => {
      store.addItem(id);
      throw new IgorError('store', 'boom');
    }),
  ).toThrow(/^\[store\] boom$/);
  expect(store.items()).toEqual([]);
});

test('a transaction holds the write lock from its start', () => {
  const project = createProject();
  const other = openStore(dir, 50);
  store.transaction(() => {
    expect(() => other.addItem(project.id)).toThrow('database is locked');
  });
  other.close();
});
