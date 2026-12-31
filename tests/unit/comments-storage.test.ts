import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Backups } from "../../src/main/storage/backups";
import { readInbox, writeInbox } from "../../src/main/storage/comments";
import { Store, checkDatabase } from "../../src/main/storage/store";
import type { InboxItem, InboxSnapshot } from "../../src/shared/comments";

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "comments-")));
  stores.push(store);
  store.create({ name: "One" });
  return { store, workspace: store.state().selectedWorkspaceId! };
}
const item = (n: number, text = "Great video, thanks for the battery install help!"): InboxItem => ({
  id: `Ug_%thread${n}`, commentId: `Ug_%thread${n}`, videoId: "abcdefghijk", author: "Viewer", text,
  publishedAt: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(),
  updatedAt: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(),
  response: "unanswered", replyCount: 0, unread: n % 2 === 0,
});
const inbox = (items: InboxItem[]): InboxSnapshot => ({
  channelId: "UC1234567890123456789012", fetchedAt: "2026-11-15T02:00:00.000Z", complete: true, items,
});
const busy = () => inbox(Array.from({ length: 100 }, (_, n) => item(99 - n, "x".repeat(3000))));
const saveLegacy = (store: Store, key: string, value: string) =>
  store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run(`comments-inbox:${key}`, value);
function reopen(store: Store) {
  store.close();
  store.open();
}

it("keeps a full inbox usable after restart, backup and restore", async () => {
  const { store, workspace } = setup();
  store.transaction(() => writeInbox(store.db, workspace, busy()));
  reopen(store);
  expect(readInbox(store.db, workspace)).toEqual(busy());
  const backups = new Backups(store);
  const path = join(store.root, "comments.creatorbackup");
  await backups.export(path);
  store.transaction(() => writeInbox(store.db, workspace, inbox([])));
  await backups.restore(backups.inspect(path).previewId);
  expect(readInbox(store.db, workspace)).toEqual(busy());
});
it("recovers a database that 0.16.1 could no longer open", () => {
  const { store, workspace } = setup();
  saveLegacy(store, workspace, JSON.stringify(busy()));
  expect(() => checkDatabase(store.db)).toThrow("Invalid backup settings.");
  reopen(store);
  expect(readInbox(store.db, workspace)).toEqual(busy());
  expect(store.db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'comments-inbox:%'").get()!.n).toBe(0);
});
it("drops an unreadable or orphaned old inbox instead of blocking startup", () => {
  const { store, workspace } = setup();
  saveLegacy(store, workspace, "{broken");
  saveLegacy(store, "00000000-0000-4000-8000-000000000000", JSON.stringify(busy()));
  reopen(store);
  expect(readInbox(store.db, workspace)).toBeNull();
  expect(store.state().workspaces).toHaveLength(1);
});
it("shortens heavily escaped text so every row stays within the limit", () => {
  const { store, workspace } = setup();
  store.transaction(() => writeInbox(store.db, workspace, inbox([item(1, "\u0001".repeat(3000))])));
  expect(() => checkDatabase(store.db)).not.toThrow();
  expect(readInbox(store.db, workspace)!.items[0]!.text.length).toBeGreaterThan(1000);
});
it("removes threads missing from a newer snapshot and isolates workspaces", () => {
  const { store, workspace } = setup();
  store.create({ name: "Two" });
  const second = store.state().selectedWorkspaceId!;
  store.transaction(() => {
    writeInbox(store.db, workspace, inbox([item(1), item(2)]));
    writeInbox(store.db, second, inbox([item(3)]));
    writeInbox(store.db, workspace, inbox([item(2)]));
  });
  expect(readInbox(store.db, workspace)!.items.map((entry) => entry.id)).toEqual([item(2).id]);
  expect(readInbox(store.db, second)!.items).toHaveLength(1);
});
it("rejects damaged or orphaned rows", () => {
  const { store, workspace } = setup();
  store.transaction(() => writeInbox(store.db, workspace, inbox([item(1)])));
  store.db.exec("DELETE FROM settings WHERE key LIKE 'comment-inbox:%'");
  expect(() => checkDatabase(store.db)).toThrow("saved comments inbox is invalid");
});
