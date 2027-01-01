import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { CatchUpCard } from "../../src/main/storage/catch-up";
import { DraftVersions } from "../../src/main/storage/draft-versions";
import { Ideas } from "../../src/main/storage/ideas";
import { Store } from "../../src/main/storage/store";
import type { InboxItem } from "../../src/shared/comments";
import type { CompetitorList } from "../../src/shared/competitors";

const channelId = `UC${"a".repeat(22)}`;
const stores: Store[] = [];
afterEach(() => { for (const store of stores.splice(0)) { store.close(); rmSync(store.root, { recursive: true, force: true }); } });
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "catch-up-")));
  stores.push(store);
  store.create({ name: "Channel" });
  return store;
}
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const comment = (id: string, hours: number, unread = true): InboxItem => ({
  id, videoId: "abcdefghijk", commentId: id, author: "Viewer", text: `Comment ${id}`, publishedAt: ago(hours), updatedAt: ago(hours),
  response: "unanswered", replyCount: 0, unread,
});
const inbox = (fetched: number, items: InboxItem[]) => ({ channelId, fetchedAt: ago(fetched), complete: true, items });
const event = (id: string, hours: number, seen = false) => ({
  id, workspaceId: id, channelId, videoId: "abcdefghijk", title: `Video ${id}`, kind: "upload" as const, at: ago(hours),
  before: null, views: 1, perHour: null, ratio: null, seen,
});
const competitors = (events: ReturnType<typeof event>[] = []): CompetitorList =>
  ({ channels: [], rates: {}, events, checksRemainingToday: 80 });

it("starts with the last week, then shows only what arrived since it was marked as seen", () => {
  const store = setup();
  const card = new CatchUpCard(store);
  const base = { channelId, competitors: competitors([event("new", 2), event("read", 2, true), event("old", 24 * 9)]),
    agentNames: [], uploads: [{ id: "abcdefghijk", title: "My video" }] };
  const first = card.get({ ...base, inbox: inbox(3, [comment("a", 5), comment("b", 24 * 10), comment("reviewed", 4, false)]) });
  expect(first.since).toBeNull();
  expect(first.comments).toEqual({ total: 1, examples: [{ id: "a", text: "Comment a", detail: "My video" }] });
  expect(first.competitors.examples.map(item => item.id)).toEqual(["new"]);
  card.mark(first.look);
  // Written an hour before the creator looked, but only fetched afterwards.
  const second = card.get({ ...base, inbox: inbox(0, [comment("late", 1), comment("a", 5)]) });
  expect(second.since).toBe(first.look.at);
  expect(second.comments.examples.map(item => item.id)).toEqual(["late"]);
  expect(second.competitors.total).toBe(0);
});
it("counts only work signed by a known agent, and keeps the marker per channel", () => {
  const store = setup();
  const idea = (title: string, notes: string) => new Ideas(store).save({ value: {
    title, notes, hook: "", angle: "", status: "idea", sources: [], tasks: [] } });
  idea("Agent idea", "Suggested by Maya B.\n\nFrom comments");
  idea("My idea", "Suggested by my wife.");
  const draft = { title: "Better title", description: "", tags: "" };
  new DraftVersions(store).save({ videoId: "abcdefghijk", channelId, name: "Maya: shorter", draft });
  new DraftVersions(store).save({ videoId: "abcdefghijk", channelId, name: "Mine", draft });
  const card = new CatchUpCard(store);
  const input = { channelId, inbox: null, competitors: competitors(), agentNames: ["Maya", "Maya B"], uploads: [] };
  const value = card.get(input);
  expect(value.agents).toMatchObject({ total: 2, drafts: 1, ideas: 1 });
  expect(value.agents.examples.map(item => item.detail).sort()).toEqual(["Idea from Maya B", "Video draft from Maya"]);
  expect(card.get({ ...input, channelId: null }).agents).toMatchObject({ total: 1, ideas: 1 });
  card.mark({ ...value.look, at: new Date().toISOString() });
  expect(card.get(input).agents.total).toBe(0);
  store.create({ name: "Other" });
  expect(card.get(input).since).toBeNull();
  expect(() => card.mark({ ...value.look, at: ago(-5) })).toThrow();
});
it("rejects a damaged marker when a backup is opened", async () => {
  const { validateLastLook } = await import("../../src/main/storage/catch-up");
  const store = setup();
  const put = (key: string, value: unknown) =>
    store.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)").run(key, JSON.stringify(value));
  const { workspaces } = store.state();
  put(`last-look:${workspaces[0]!.id}`, { at: ago(1), commentsThrough: ago(1) });
  expect(() => validateLastLook(store.db, workspaces)).not.toThrow();
  put(`last-look:${workspaces[0]!.id}`, { at: "yesterday" });
  expect(() => validateLastLook(store.db, workspaces)).toThrow();
});
