import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CredentialVault } from "../../src/main/credentials";
import { AI } from "../../src/main/shorts/ai";
import { MAX_REPLY_RECORDS, readReplies, writeInbox, writeReply } from "../../src/main/storage/comments";
import { checkDatabase, Store } from "../../src/main/storage/store";
import { CommentChecks } from "../../src/main/youtube/comment-checks";
import { GoogleError } from "../../src/main/youtube/http";
import { YouTube } from "../../src/main/youtube/service";
import { CoreError } from "../../src/shared/contracts";
import { parseThreads } from "../../src/shared/comments";
import { replyText, sameText, type PostReplyInput, type ReplyRecord } from "../../src/shared/comment-replies";

const channelId = "UC1234567890123456789012";
const viewer = `UC${"v".repeat(22)}`;
const at = "2026-12-01T10:00:00.000Z";
const stores: Store[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
type Reply = { id: string; author: string; text: string; at: string };
/** A small stand-in for YouTube with one conversation. */
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "replies-")));
  stores.push(store);
  store.create({ name: "One" });
  const workspace = store.state().selectedWorkspaceId!;
  const vault = new CredentialVault(store.root, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  });
  const remote = {
    text: "Which battery is that?", exists: true, canReply: true, replies: [] as Reply[],
    posts: [] as { auth: string; body: unknown }[],
    onPost: (): Response | null => null, readback: true,
  };
  const snippet = (reply: Reply) => ({ id: reply.id, snippet: {
    parentId: "c1", authorDisplayName: "Someone", authorChannelId: { value: reply.author },
    textOriginal: reply.text, publishedAt: reply.at, updatedAt: reply.at,
  } });
  const youtube = new YouTube(store, vault, async () => {}, async (raw, init) => {
    const url = new URL(raw);
    const auth = (init.headers as Record<string, string>).Authorization!;
    if (url.pathname.endsWith("/commentThreads"))
      return Response.json({ items: remote.exists ? [{ id: "t1", snippet: {
        channelId, videoId: "abcdefghijk", canReply: remote.canReply, totalReplyCount: remote.replies.length,
        topLevelComment: { id: "c1", snippet: {
          authorDisplayName: "Viewer", authorChannelId: { value: viewer },
          textOriginal: remote.text, publishedAt: at, updatedAt: at,
        } },
      } }] : [] });
    if (url.pathname.endsWith("/comments") && init.method === "POST") {
      const body = JSON.parse(String(init.body)) as { snippet: { textOriginal: string } };
      remote.posts.push({ auth, body });
      const early = remote.onPost();
      if (early) return early;
      const reply = { id: `c1.r${remote.posts.length}`, author: channelId, text: body.snippet.textOriginal, at: new Date().toISOString() };
      remote.replies.push(reply);
      return Response.json(snippet(reply));
    }
    if (url.pathname.endsWith("/comments")) {
      const id = url.searchParams.get("id");
      if (id && !remote.readback) return Response.json({ items: [] });
      return Response.json({ items: remote.replies.filter(r => !id || r.id === id).map(snippet) });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  const client = { client_id: "test.apps.googleusercontent.com", client_secret: "fixture" };
  const tokens = (access_token: string, scopes: string[]) =>
    ({ access_token, refresh_token: "refresh", expiresAt: 4e12, scopes });
  vault.set(`youtube-${workspace}`, JSON.stringify({ client, tokens: tokens("reader", []) }));
  const allow = () => vault.set(`youtube-edit-${workspace}`, JSON.stringify({
    client, channelId, tokens: tokens("editor", ["https://www.googleapis.com/auth/youtube.force-ssl"]),
  }));
  const put = store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)");
  put.run(`youtube-snapshot-${workspace}`, JSON.stringify({
    id: channelId, title: "Mine", views: 1, subscribers: 1, videos: 1, syncedAt: at,
  }));
  store.transaction(() => writeInbox(store.db, workspace, {
    channelId, fetchedAt: at, complete: true, items: [{
      id: "t1", commentId: "c1", videoId: "abcdefghijk", author: "Viewer", text: remote.text,
      publishedAt: at, updatedAt: at, response: "unanswered", replyCount: 0, unread: true,
    }],
  }));
  const approve = (text = "A 200 Ah lithium.", change: Partial<PostReplyInput> = {}): PostReplyInput => ({
    threadId: "t1", commentId: "c1", channelId, videoId: "abcdefghijk",
    commentText: "Which battery is that?", text, confirmed: true, ...change,
  });
  return { store, vault, workspace, youtube, remote, approve, allow };
}
const later = (minutes: number) => vi.useFakeTimers({ now: Date.now() + minutes * 60_000, toFake: ["Date"] });

it("posts exactly the approved text once, confirms it and updates the inbox", async () => {
  const { youtube, remote, approve, allow, store } = setup();
  allow();
  const text = "First line\nSecond line 🚐";
  const result = await youtube.replies.post(approve(text));
  expect(remote.posts).toEqual([{ auth: "Bearer editor", body: { snippet: { parentId: "c1", textOriginal: text } } }]);
  expect(result.outcome).toBe("verified");
  expect(result.inbox.items[0]).toMatchObject({ response: "responded", unread: false, replyCount: 1 });
  expect(result.records).toMatchObject([{ text, result: "verified", replyId: "c1.r1" }]);
  // Your own reply must not come back as news.
  const inbox = youtube.commentsInbox()!;
  const refreshed = await youtube.refreshComments();
  expect(refreshed.items[0]).toMatchObject({ unread: false, updatedAt: inbox.items[0]!.updatedAt });
  checkDatabase(store.db);
});
it("needs separate posting permission while reading keeps working", async () => {
  const { youtube, remote, approve } = setup();
  await expect(youtube.replies.post(approve())).rejects.toThrow("permission");
  expect((await youtube.refreshComments()).items).toHaveLength(1);
  expect(remote.posts).toEqual([]);
});
it("refuses unapproved, malformed or mismatched replies before sending", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  for (const input of [
    approve("Hi", { confirmed: false as never }), approve("  padded "), approve(""), approve("x".repeat(3001)),
    approve("bad\u0000text"), approve("\ud800"), approve("Hi", { channelId: "UC9999999999999999999999" }),
    approve("Hi", { threadId: "other" }), approve("Hi", { commentId: "c2" }), approve("Hi", { commentText: "Something else" }),
  ]) await expect(youtube.replies.post(input)).rejects.toThrow();
  expect(remote.posts).toEqual([]);
});
it("rechecks the comment on YouTube before posting", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  remote.text = "Edited since";
  await expect(youtube.replies.post(approve())).rejects.toThrow("changed since you reviewed");
  remote.text = "Which battery is that?";
  remote.canReply = false;
  await expect(youtube.replies.post(approve())).rejects.toThrow("does not allow replies");
  remote.exists = false;
  await expect(youtube.replies.post(approve())).rejects.toThrow("deleted, hidden or held");
  expect(remote.posts).toEqual([]);
  expect(youtube.replies.list()).toEqual([]);
});
it("does not send the same reply twice", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  await youtube.replies.post(approve());
  expect((await youtube.replies.post(approve())).outcome).toBe("existing");
  // YouTube's list may lag behind the write.
  remote.replies = [];
  await expect(youtube.replies.post(approve())).rejects.toThrow("just posted this same reply");
  expect(remote.posts).toHaveLength(1);
  expect((await youtube.replies.post(approve("Something new"))).outcome).toBe("verified");
});
it("settles a lost answer by reading YouTube, never by sending again", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  remote.onPost = () => { throw new Error("connection lost"); };
  expect((await youtube.replies.post(approve())).outcome).toBe("uncertain");
  await expect(youtube.replies.post(approve("A 200 Ah lithium!"))).rejects.toThrow("still unconfirmed");
  expect((await youtube.replies.check({ threadId: "t1" })).outcome).toBe("uncertain");
  remote.replies.push({ id: "c1.lost", author: channelId, text: "A 200 Ah lithium.", at: new Date().toISOString() });
  const result = await youtube.replies.post(approve("A 200 Ah lithium!"));
  expect(result).toMatchObject({ outcome: "existing", records: [{ result: "verified", replyId: "c1.lost" }] });
  expect(result.inbox.items[0]!.response).toBe("responded");
  expect(remote.posts).toHaveLength(1);
});
it("allows a new try once a lost reply is known to be missing, including after a crash", async () => {
  const { youtube, remote, approve, allow, store, workspace } = setup();
  allow();
  store.transaction(() => writeReply(store.db, workspace, {
    id: "3f0c8a52-6c1b-4f0e-9a57-0d2f5d1f7f10", threadId: "t1", commentId: "c1", channelId, videoId: null,
    text: "A 200 Ah lithium.", at: new Date().toISOString(), result: "sending", replyId: null,
  }));
  await expect(youtube.replies.post(approve())).rejects.toThrow("still unconfirmed");
  later(11);
  expect((await youtube.replies.post(approve())).outcome).toBe("verified");
  expect(youtube.replies.list().map(r => r.result).sort()).toEqual(["failed", "verified"]);
  expect(remote.posts).toHaveLength(1);
});
it("reports a refusal as not posted and a missing readback as unconfirmed", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  remote.onPost = () => Response.json({ error: { errors: [{ reason: "forbidden" }] } }, { status: 403 });
  await expect(youtube.replies.post(approve())).rejects.toThrow("nothing was posted");
  expect(youtube.replies.list()[0]!.result).toBe("failed");
  remote.onPost = () => null;
  remote.readback = false;
  expect((await youtube.replies.post(approve())).outcome).toBe("accepted");
  await youtube.replies.check({ threadId: "t1" });
  expect(youtube.replies.list().some(r => r.result === "verified")).toBe(true);
});
it("keeps a viewer reply it has not shown marked as new", async () => {
  const { youtube, remote, approve, allow } = setup();
  allow();
  remote.replies.push({ id: "v", author: viewer, text: "Same question", at });
  expect((await youtube.replies.post(approve())).inbox.items[0]).toMatchObject({ unread: true, replyCount: 2 });
});
it("bounds and validates saved reply records", () => {
  const { store, workspace } = setup();
  const record = (n: number, result: ReplyRecord["result"]): ReplyRecord => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, threadId: "t1", commentId: "c1", channelId,
    videoId: null, text: "\"\\\n".repeat(1000), at: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(), result, replyId: null,
  });
  store.transaction(() => {
    writeReply(store.db, workspace, record(0, "uncertain"));
    for (let n = 1; n <= MAX_REPLY_RECORDS + 1; n++) writeReply(store.db, workspace, record(n, "verified"));
  });
  const saved = readReplies(store.db, workspace);
  expect(saved).toHaveLength(MAX_REPLY_RECORDS + 1);
  expect(saved.at(-1)!.result).toBe("uncertain");
  checkDatabase(store.db);
  store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)")
    .run("comment-reply:00000000-0000-4000-8000-000000000000:x", "{}");
  expect(() => checkDatabase(store.db)).toThrow("comments inbox is invalid");
});
it("compares replies by what a person reads", () => {
  expect(sameText("Hi  there\r\nfriend ", "Hi there friend")).toBe(true);
  expect(sameText("Hi there", "Hi, there")).toBe(false);
  expect(replyText.safeParse("Tab\tand\nline").success).toBe(true);
});
it("does not call a different sample of replies new activity", () => {
  const thread = (updated: string, count = 9) => [{ items: [{ id: "t", snippet: {
    channelId, videoId: "abcdefghijk", totalReplyCount: count,
    topLevelComment: { id: "t", snippet: { authorDisplayName: "V", publishedAt: at, updatedAt: updated } },
  } }] }];
  const first = parseThreads(thread("2026-12-05T00:00:00Z"), channelId, null, true, at);
  const read = { ...first, items: first.items.map(item => ({ ...item, unread: false })) };
  const second = parseThreads(thread("2026-12-03T00:00:00Z"), channelId, read, true, at);
  expect(second.items[0]).toMatchObject({ unread: false, updatedAt: "2026-12-05T00:00:00Z" });
  expect(parseThreads(thread("2026-12-06T00:00:00Z"), channelId, read, true, at).items[0]!.unread).toBe(true);
});

it("drafts with only the comment context, and only after permission", async () => {
  const { store, vault, youtube, remote } = setup();
  const sent: { url: string; init: RequestInit }[] = [];
  let answer = JSON.stringify({ reply: " A 200 Ah lithium. " });
  const ai = new AI(store, vault, async (url, init) => {
    sent.push({ url, init });
    return Response.json({ message: { content: answer } });
  });
  const configure = (allowed: boolean) => ai.save({ apiKey: "", config: {
    purpose: "replies", kind: "ollama", baseURL: "http://localhost:11434", model: "llama", allowed, contextChars: 2000,
  } });
  const { context } = await youtube.replyContext({ threadId: "t1", instructions: "Be brief" });
  const signal = new AbortController().signal;
  await expect(ai.draftReply(context, signal)).rejects.toThrow("Configure a reply draft provider");
  configure(false);
  await expect(ai.draftReply(context, signal)).rejects.toThrow("Allow this provider");
  expect(sent).toEqual([]);
  configure(true);
  expect(await ai.draftReply(context, signal)).toBe("A 200 Ah lithium.");
  const body = String(sent[0]!.init.body);
  expect(body).toContain("Which battery is that?");
  for (const secret of ["editor", "reader", "refresh", channelId, "Viewer\"", "c1"]) expect(body).not.toContain(secret);
  expect(new Headers(sent[0]!.init.headers).has("Authorization")).toBe(false);
  answer = "not json";
  await expect(ai.draftReply(context, signal)).rejects.toThrow("usable reply");
  expect(remote.posts).toEqual([]);
});

function checksSetup() {
  const context = setup();
  const { store, workspace, youtube } = context;
  let now = Date.parse(at);
  let failure: Error | null = null;
  let calls = 0;
  const checks = new CommentChecks(store, {
    state: () => youtube.state(),
    refreshComments: async () => {
      calls++;
      if (failure) throw failure;
      const inbox = { ...youtube.commentsInbox()!, fetchedAt: new Date(now).toISOString() };
      store.transaction(() => writeInbox(store.db, workspace, inbox));
      return inbox;
    },
  }, (operation) => operation(), () => now);
  return {
    ...context, checks, calls: () => calls,
    fail: (error: Error | null) => { failure = error; },
    wait: async (minutes: number) => { now += minutes * 60_000; await checks.tick(); },
  };
}
it("checks only after opting in, at the chosen interval, and stops when turned off", async () => {
  const { checks, calls, wait, store } = checksSetup();
  await wait(10_000);
  expect(calls()).toBe(0);
  checks.set({ minutes: 30 });
  await wait(0);
  expect(calls()).toBe(1);
  await wait(29);
  expect(calls()).toBe(1);
  await wait(1);
  expect(calls()).toBe(2);
  checkDatabase(store.db);
  expect(() => checks.set({ minutes: 1 })).toThrow();
  checks.set({ minutes: null });
  await wait(500);
  expect(calls()).toBe(2);
});
it("backs off after failures and recovers", async () => {
  const { checks, calls, wait, fail, youtube } = checksSetup();
  const before = youtube.commentsInbox();
  checks.set({ minutes: 15 });
  fail(new CoreError("REMOTE_ERROR", "Offline."));
  await wait(15);
  expect(checks.state()).toMatchObject({ error: "Offline.", paused: false });
  await wait(15); // second failure waits twice as long
  await wait(15);
  expect(calls()).toBe(2);
  expect(youtube.commentsInbox()).toEqual(before);
  fail(null);
  await wait(15);
  expect(calls()).toBe(3);
  expect(checks.state().error).toBeNull();
});
it("waits hours for quota and pauses when access is refused", async () => {
  const { checks, calls, wait, fail } = checksSetup();
  checks.set({ minutes: 15 });
  fail(new GoogleError(403, "quotaExceeded"));
  await wait(15);
  await wait(179);
  expect(calls()).toBe(1);
  await wait(1);
  expect(calls()).toBe(2);
  fail(new GoogleError(401, "authError"));
  await wait(400);
  expect(checks.state()).toMatchObject({ paused: true, nextAt: null });
  await wait(5000);
  expect(calls()).toBe(3);
  fail(null);
  checks.set({ minutes: 15 });
  await wait(0);
  expect(calls()).toBe(4);
});
it("keeps checks with their channel and forgets them on disconnect", async () => {
  const { checks, calls, wait, store, workspace, youtube } = checksSetup();
  checks.set({ minutes: 15 });
  store.create({ name: "Two" });
  await wait(500);
  expect(calls()).toBe(0);
  expect(checks.state().minutes).toBeNull();
  store.select({ id: workspace });
  expect(checks.state().minutes).toBe(15);
  youtube.disconnect();
  expect(store.setting(`comment-checks:${workspace}`, null)).toBeNull();
});
