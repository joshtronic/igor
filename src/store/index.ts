import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { schema, schemaVersion } from "./schema.ts";

export type Project = { id: number; name: string; path: string };

export type Event = {
  seq: number;
  at: string;
  projectId: number;
  itemId: number;
  kind: string;
  data: unknown;
};

export type NewEvent = Omit<Event, "seq" | "at">;

export type Store = {
  addProject: (p: { name: string; path: string }) => Project;
  projects: () => Project[];
  append: (e: NewEvent) => Event;
  events: (filter?: { itemId?: number }) => Event[];
  nextItemId: () => number;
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
  data: JSON.parse(row.data),
});

function migrate(db: Database): void {
  const { user_version } = db
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get() ?? { user_version: 0 };
  if (user_version === schemaVersion) return;
  if (user_version !== 0) {
    throw new Error(
      `igor.db is schema ${user_version}; this igor knows ${schemaVersion}`,
    );
  }
  db.transaction(() => {
    db.run(schema);
    db.run(`PRAGMA user_version = ${schemaVersion}`);
  })();
}

export function openStore(dir: string): Store {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, "igor.db"), { strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 5000");
  migrate(db);

  return {
    addProject: ({ name, path }) => {
      const row = db
        .query<Project, [string, string]>(
          "INSERT INTO projects (name, path) VALUES (?, ?) RETURNING *",
        )
        .get(name, path);
      if (!row) throw new Error("addProject returned no row");
      return row;
    },

    projects: () =>
      db.query<Project, []>("SELECT * FROM projects ORDER BY id").all(),

    append: (e) => {
      const row = db
        .query<EventRow, [string, number, number, string, string]>(
          `INSERT INTO events (at, project_id, item_id, kind, data)
           VALUES (?, ?, ?, ?, ?) RETURNING *`,
        )
        .get(
          new Date().toISOString(),
          e.projectId,
          e.itemId,
          e.kind,
          JSON.stringify(e.data),
        );
      if (!row) throw new Error("append returned no row");
      return toEvent(row);
    },

    events: (filter = {}) => {
      const rows =
        filter.itemId === undefined
          ? db.query<EventRow, []>("SELECT * FROM events ORDER BY seq").all()
          : db
              .query<EventRow, [number]>(
                "SELECT * FROM events WHERE item_id = ? ORDER BY seq",
              )
              .all(filter.itemId);
      return rows.map(toEvent);
    },

    nextItemId: () => {
      const row = db
        .query<{ id: number }, []>(
          "INSERT INTO item_ids DEFAULT VALUES RETURNING id",
        )
        .get();
      if (!row) throw new Error("nextItemId returned no row");
      return row.id;
    },

    close: () => db.close(),
  };
}
