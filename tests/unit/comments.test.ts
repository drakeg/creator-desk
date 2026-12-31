import { describe, expect, it } from "vitest";
import { commentReplyContext, inboxSnapshot, parseReplies, parseThreads, replyPage, selectInboxItems, threadPage } from "../../src/shared/comments";

const channel = "UC1234567890123456789012";
const other = "UC0000000000000000000000";
function comment(id: string, author: string, updated = "2026-11-15T01:00:00Z") {
  return { id, snippet: {
    authorDisplayName: author, authorChannelId: { value: author === "owner" ? channel : other },
    textOriginal: "Useful video!", publishedAt: "2026-11-15T00:00:00Z", updatedAt: updated,
  } };
}
function thread(id: string, count: number, replies: ReturnType<typeof comment>[] = []) {
  return {
    id, snippet: {
      channelId: channel, videoId: "abcdefghijk",
      topLevelComment: comment(id+"-top", "viewer"), totalReplyCount: count,
    }, replies: { comments: replies },
  };
}
function parse(items: ReturnType<typeof thread>[], prior: ReturnType<typeof parseThreads> | null = null) {
  return parseThreads([threadPage.parse({ items })], channel, prior, true, "2026-11-15T02:00:00Z");
}
describe("channel comments triage", () => {
  it("only claims unanswered when all returned replies are covered", () => {
    const result = parse([
      thread("a", 0),
      thread("b", 1, [comment("reply", "viewer")]),
      thread("c", 3, [comment("partial", "viewer")]),
      thread("d", 3, [comment("own-reply", "owner")]),
    ]);
    expect(result.items.map(i => i.response)).toEqual([
      "unanswered", "unanswered", "unknown", "responded",
    ]);
  });
  it("retains read state and marks changed conversations unread", () => {
    const first = parse([thread("a", 0)]);
    expect(first.items[0]?.unread).toBe(true);
    const reviewed = inboxSnapshot.parse({
      ...first, items: first.items.map(i => ({ ...i, unread: false })),
    });
    expect(parse([thread("a", 0)], reviewed).items[0]?.unread).toBe(false);
    expect(parse([thread("a", 1, [comment("r", "viewer")])], reviewed).items[0]?.unread).toBe(true);
  });
  it("rejects cross-channel history and excludes owner's own top-level comments", () => {
    const first = parse([thread("a", 0)]);
    const fromOther = inboxSnapshot.parse({ ...first, channelId: other,
      items: first.items.map(i => ({ ...i, unread: false })) });
    expect(parse([thread("a", 0)], fromOther).items[0]?.unread).toBe(true);
    const own = thread("owner-top", 0);
    own.snippet.topLevelComment = comment("top", "owner");
    expect(parse([own]).items).toHaveLength(0);
  });
  it("searches only the cached inbox, combining author, text and video ID with status", () => {
    const original = parse([thread("a", 0), thread("b", 1, [comment("reply", "viewer")])]);
    const [a, b] = original.items;
    const items = [
      { ...a!, author: "Alice", text: "Solar wiring", videoId: "abcdefghijk" },
      { ...b!, author: "Bob", text: "Battery advice", videoId: null, unread: false },
    ];
    expect(selectInboxItems(items, "all", "solar", "recent").map(x => x.id)).toEqual(["a"]);
    expect(selectInboxItems(items, "all", "BOB", "recent").map(x => x.id)).toEqual(["b"]);
    expect(selectInboxItems(items, "new", "battery", "recent")).toEqual([]);
    expect(selectInboxItems(items, "all", "abcdefghijk", "recent").map(x => x.id)).toEqual(["a"]);
    expect(original.items).toHaveLength(2);
  });
  it("prioritizes unread then unanswered then unknown, with stable recent ordering", () => {
    const original = parse([thread("a", 0), thread("b", 0), thread("c", 0), thread("d", 0)]);
    const [a, b, c, d] = original.items;
    const items = [
      { ...a!, unread: false, response: "responded" as const },
      { ...b!, unread: false, response: "unknown" as const },
      { ...c!, unread: false, response: "unanswered" as const },
      { ...d!, unread: true, response: "responded" as const },
    ];
    expect(selectInboxItems(items, "all", "", "attention").map(x => x.id))
      .toEqual(["d", "c", "b", "a"]);
    expect(selectInboxItems(items, "unknown", "", "attention").map(x => x.id))
      .toEqual(["b"]);
    expect(selectInboxItems(items, "all", "", "recent").map(x => x.id))
      .toEqual(["a", "b", "c", "d"]);
    expect(items.map(x => x.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("formats selected comment context for manual replies without inventing a response", () => {
    const item = parse([thread("thread", 0)]).items[0]!;
    const value = commentReplyContext(item);
    expect(value).toContain("Author: viewer");
    expect(value).toContain("Comment: Useful video!");
    expect(value).toContain("Video ID: abcdefghijk");
    expect(value).toContain("Comment ID: thread-top");
    expect(value).toContain("post manually on YouTube");
    expect(value).not.toContain("Bearer");
    expect(commentReplyContext({ ...item, author: "", text: "", videoId: null }))
      .toContain("Video ID: Unavailable");
  });
  it("keeps older saved threads only when a refresh stops before reaching them", () => {
    const dated = (id: string, publishedAt: string) => {
      const value = thread(id, 0);
      value.snippet.topLevelComment.snippet.publishedAt = publishedAt;
      return value;
    };
    const page = (items: ReturnType<typeof thread>[]) => [threadPage.parse({ items })];
    const old = dated("old", "2026-01-01T00:00:00Z");
    const deleted = dated("deleted", "2026-11-14T12:00:00Z");
    const first = parseThreads(page([deleted, old]), channel, null, true, "2026-11-15T02:00:00Z");
    const fresh = page([dated("new", "2026-11-15T00:00:00Z"), dated("mid", "2026-11-14T00:00:00Z")]);
    const partial = parseThreads(fresh, channel, first, false, "2026-11-16T00:00:00Z");
    expect(partial.items.map(i => [i.id, i.checkedAt])).toEqual([
      ["new", "2026-11-16T00:00:00Z"], ["mid", "2026-11-16T00:00:00Z"], ["old", "2026-11-15T02:00:00Z"],
    ]);
    expect(parseThreads(fresh, channel, first, true, "2026-11-16T00:00:00Z").items.map(i => i.id)).toEqual(["new", "mid"]);
  });
  it("keeps a checked answer until the conversation changes", () => {
    const partial = thread("a", 3, [comment("r1", "viewer")]);
    const first = parse([partial]);
    const checked = inboxSnapshot.parse({ ...first, items: first.items.map(i =>
      ({ ...i, response: "responded", repliesCheckedAt: "2026-11-15T03:00:00Z" })) });
    expect(parse([partial], checked).items[0]).toMatchObject({ response: "responded", repliesCheckedAt: "2026-11-15T03:00:00Z" });
    const changed = parse([thread("a", 4, [comment("r1", "viewer")])], checked).items[0]!;
    expect(changed).toMatchObject({ response: "unknown", unread: true });
    expect(changed.repliesCheckedAt).toBeUndefined();
  });
  it("orders replies and only calls a thread unanswered when all were read", () => {
    const pages = [replyPage.parse({ items: [comment("b", "viewer"), comment("a", "viewer"), comment("a", "viewer")] })];
    expect(parseReplies(pages, channel, true)).toMatchObject({ response: "unanswered", replies: [{ id: "a" }, { id: "b" }] });
    expect(parseReplies(pages, channel, false).response).toBe("unknown");
    expect(parseReplies([replyPage.parse({ items: [comment("o", "owner")] })], channel, false).response).toBe("responded");
  });
  it("filters by video, recent activity and video title", () => {
    const [a, b] = parse([thread("a", 0), thread("b", 0)]).items;
    const items = [{ ...a!, updatedAt: "2026-11-01T00:00:00Z" }, { ...b!, videoId: "zzzzzzzzzzz" }];
    const ids = (query: string, scope: Parameters<typeof selectInboxItems>[4]) =>
      selectInboxItems(items, "all", query, "recent", scope).map(i => i.id);
    expect(ids("", { videoId: "zzzzzzzzzzz" })).toEqual(["b"]);
    expect(ids("", { since: "2026-11-10T00:00:00.000Z" })).toEqual(["b"]);
    expect(ids("solar", { titles: new Map([["abcdefghijk", "Solar setup"]]) })).toEqual(["a"]);
  });
  it("validates bad comment thread data", () => {
    expect(threadPage.safeParse({ items: [{ ...thread("x", 0), snippet: {
      ...thread("x", 0).snippet, totalReplyCount: -1,
    } }] }).success).toBe(false);
  });
});
