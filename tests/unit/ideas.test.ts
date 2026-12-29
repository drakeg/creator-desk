import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, checkDatabase } from "../../src/main/storage/store";
import { Backups } from "../../src/main/storage/backups";
import { Ideas } from "../../src/main/storage/ideas";
import {
  copiesSourceTitle, emptyIdea, ideaDraft, ideaProgress, selectIdeas, saveIdeaInput,
  type IdeaDraft, type IdeaRecord,
} from "../../src/shared/ideas";

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "ideas-")));
  stores.push(store);
  const workspace = store.create({ name: "First" });
  return { store, workspace, ideas: new Ideas(store) };
}
const source = {
  videoId: "abcdefghijk", title: "RV Solar: Battery Upgrade!", channelTitle: "RV creator",
  publishedAt: "2026-11-01T00:00:00Z", checkedAt: "2026-12-01T00:00:00.000Z",
};
const draft = (change: Partial<IdeaDraft> = {}): IdeaDraft =>
  ({ ...emptyIdea([source]), title: "What I'd change after a year on lithium", ...change });

it("requires an original title and citation-only sources", () => {
  expect(ideaDraft.safeParse(draft()).success).toBe(true);
  expect(ideaDraft.safeParse(draft({ title: "rv solar – battery upgrade" })).success).toBe(false);
  expect(copiesSourceTitle("!!!", [{ title: "???" }])).toBe(false);
  expect(ideaDraft.safeParse(draft({ title: "  x " })).success).toBe(false);
  expect(saveIdeaInput.safeParse({ value: {
    ...draft(), sources: [{ ...source, downloadUrl: "https://example.com/video.mp4" }],
  } }).success).toBe(false);
  expect(ideaDraft.safeParse(draft({ sources: Array(6).fill(source) })).success).toBe(false);
});
it("persists, edits, isolates and removes ideas per workspace", () => {
  const { store, workspace, ideas } = setup();
  const first = ideas.save({ value: draft() })[0]!;
  const edited = ideas.save({ id: first.id, value: draft({ status: "ready", hook: "It died at 2am" }) });
  expect(edited).toHaveLength(1);
  expect(edited[0]).toMatchObject({ id: first.id, createdAt: first.createdAt, status: "ready" });
  store.create({ name: "Second" });
  expect(ideas.list()).toEqual([]);
  expect(() => ideas.save({ id: first.id, value: draft() })).toThrow(/does not belong/);
  expect(() => ideas.remove({ id: first.id })).toThrow(/does not belong/);
  store.select({ id: workspace.id });
  store.close(); store.open();
  expect(ideas.list()[0]?.hook).toBe("It died at 2am");
  expect(ideas.remove({ id: first.id })).toEqual([]);
});
it("refuses an oversized idea instead of making the database unreadable", () => {
  const { store, ideas } = setup();
  expect(() => ideas.save({ value: draft({
    angle: "\"".repeat(1200), notes: "\"".repeat(2000),
    tasks: Array.from({ length: 12 }, () => ({ text: "\"".repeat(160), done: false })),
  }) })).toThrow(/too long/);
  expect(ideas.list()).toEqual([]);
  expect(checkDatabase(store.db)).toHaveLength(1);
});
it("stops at the per-workspace limit but still allows edits", () => {
  const { ideas } = setup();
  let last: IdeaRecord[] = [];
  for (let i = 0; i < 200; i++) last = ideas.save({ value: draft({ title: `Idea number ${i}` }) });
  expect(() => ideas.save({ value: draft() })).toThrow(/200-idea limit/);
  expect(ideas.save({ id: last[0]!.id, value: draft({ notes: "ok" }) })).toHaveLength(200);
}, 30000);
it("restores ideas from a backup and rejects tampered records", async () => {
  const { store, ideas } = setup();
  const saved = ideas.save({ value: draft() })[0]!;
  const backups = new Backups(store);
  const path = join(store.root, "ideas.creatorbackup");
  await backups.export(path);
  ideas.remove({ id: saved.id });
  await backups.restore(backups.inspect(path).previewId);
  expect(ideas.list()).toEqual([saved]);
  const write = (value: unknown) => store.db.prepare("UPDATE settings SET value=? WHERE key=?")
    .run(JSON.stringify(value), `idea:${saved.workspaceId}:${saved.id}`);
  for (const bad of [
    { ...saved, status: "viral" }, { ...saved, title: source.title },
    { ...saved, workspaceId: "8d6d6ad8-4d7e-4c8e-9a39-0d8c0a6a1e11" },
  ]) {
    write(bad);
    expect(() => checkDatabase(store.db)).toThrow(/idea is invalid/);
  }
  write(saved);
  expect(checkDatabase(store.db)).toHaveLength(1);
});
it("orders by recorded progress and names the next unfinished step", () => {
  const record = (id: number, change: Partial<IdeaDraft>): IdeaRecord => ({
    ...draft(change), id: `00000000-0000-4000-8000-00000000000${id}`,
    workspaceId: "00000000-0000-4000-8000-000000000099",
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: `2026-12-0${id}T00:00:00.000Z`,
  });
  const bare = record(1, { sources: [] });
  const started = record(2, { hook: "h", angle: "a", tasks: [{ text: "Film install", done: false }] });
  const ready = record(3, { status: "ready" });
  const archived = record(4, { status: "archived", notes: "generator" });
  expect(ideaProgress(bare)).toEqual({ done: 0, total: 3, next: "Write the hook" });
  expect(ideaProgress(started)).toEqual({ done: 3, total: 4, next: "Film install" });
  expect(ideaProgress(archived).next).toBeNull();
  const all = [bare, archived, started, ready];
  const ids = (options: Parameters<typeof selectIdeas>[1]) =>
    selectIdeas(all, options).map((idea) => Number(idea.id.at(-1)));
  expect(ids({ search: "", status: "active", sort: "ready" })).toEqual([3, 2, 1]);
  expect(ids({ search: "", status: "all", sort: "recent" })).toEqual([4, 3, 2, 1]);
  expect(ids({ search: "GENERATOR", status: "all", sort: "ready" })).toEqual([4]);
  expect(ids({ search: "film install", status: "active", sort: "ready" })).toEqual([2]);
  expect(all[0]).toBe(bare);
});
