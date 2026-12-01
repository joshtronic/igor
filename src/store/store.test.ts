import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store } from "./index.ts";

let dir: string;
let store: Store;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "igor-store-"));
  store = openStore(dir);
});

afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

const event = (itemId: number, data: unknown = {}) => ({
  projectId: 1,
  itemId,
  kind: "test.event",
  data,
});

test("opening a new folder creates igor.db", async () => {
  expect(await Bun.file(join(dir, "igor.db")).exists()).toBe(true);
});

test("reopening keeps the data", () => {
  store.addProject({ name: "igor", path: "/repos/igor" });
  store.append(event(1));
  store.close();
  store = openStore(dir);
  expect(store.projects().map((p) => p.name)).toEqual(["igor"]);
  expect(store.events()).toHaveLength(1);
});

test("append returns an increasing seq and an ISO time", () => {
  const a = store.append(event(1));
  const b = store.append(event(1));
  expect(b.seq).toBeGreaterThan(a.seq);
  expect(new Date(a.at).toISOString()).toBe(a.at);
});

test("events for one item come back in seq order", () => {
  store.append(event(1, { n: 1 }));
  store.append(event(2, { n: 2 }));
  store.append(event(2, { n: 3 }));
  const found = store.events({ itemId: 2 });
  expect(found.map((e) => e.data)).toEqual([{ n: 2 }, { n: 3 }]);
});

test("data round-trips a nested object and a 300KB string", () => {
  const big = "x".repeat(300_000);
  store.append(event(1, { nested: { list: [1, "two", null] }, big }));
  expect(store.events()[0]?.data).toEqual({
    nested: { list: [1, "two", null] },
    big,
  });
});

test("the store has no way to change or remove history", () => {
  const names = Object.keys(store).filter((k) =>
    /update|delete|remove|edit/i.test(k),
  );
  expect(names).toEqual([]);
});

test("the database refuses to change or remove events", () => {
  store.append(event(1));
  store.close();
  const raw = new Database(join(dir, "igor.db"));
  expect(() => raw.run("UPDATE events SET kind = 'x'")).toThrow();
  expect(() => raw.run("DELETE FROM events")).toThrow();
  raw.close();
  store = openStore(dir);
  expect(store.events()).toHaveLength(1);
});

test("a second project with the same path is refused", () => {
  store.addProject({ name: "igor", path: "/repos/igor" });
  expect(() =>
    store.addProject({ name: "other", path: "/repos/igor" }),
  ).toThrow();
});

test("item ids are one counter across all projects", () => {
  expect(store.nextItemId()).toBe(1);
  expect(store.nextItemId()).toBe(2);
  store.close();
  store = openStore(dir);
  expect(store.nextItemId()).toBe(3);
});
