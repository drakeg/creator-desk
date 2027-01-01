import { describe, expect, it } from "vitest";
import { commentInsights } from "../../src/shared/comment-insights";
import type { InboxItem } from "../../src/shared/comments";

let n = 0;
const comment = (text: string, change: Partial<InboxItem> = {}): InboxItem => ({
  id: `thread-${++n}`, commentId: `comment-${n}`, videoId: "abcdefghijk", author: `Viewer ${n}`, text,
  publishedAt: new Date(Date.parse("2026-12-01T00:00:00Z") + n * 1000).toISOString(),
  updatedAt: "2026-12-01T00:00:00.000Z", response: "unanswered", replyCount: 0, unread: true, ...change,
});
const kinds = (text: string) => commentInsights([comment(text)], []).insights.map(item => `${item.kind}: ${item.text}`);

describe("what viewers ask for", () => {
  it("separates questions, requests and problems, and keeps the viewer's wording", () => {
    expect(kinds("Great tour. Which inverter did you choose? Thanks!")).toEqual(["question: Which inverter did you choose?"]);
    expect(kinds("How much does the pin box weigh")).toHaveLength(1);
    expect(kinds("Can you make a video about tire pressure?")).toEqual(["request: Can you make a video about tire pressure?"]);
    expect(kinds("I’d love to see the basement storage.")).toEqual(["request: I'd love to see the basement storage."]);
    expect(kinds("The link doesn't work.")).toEqual(["problem: The link doesn't work."]);
    expect(kinds("The music is too loud. What truck is that?")).toHaveLength(2);
  });
  it("does not turn praise or statements into requests", () => {
    for (const text of ["Loved this, thank you so much!", "What a beautiful rig!", "We camped there last summer.",
      "https://example.com/?a=why", ""]) expect(kinds(text), text).toEqual([]);
  });
  it("never includes who wrote it, and keeps an unknown reply state unknown", () => {
    const result = commentInsights([
      comment("Is it heavy?", { author: "Private Person", response: "unknown" }),
      comment("Is it tall?", { response: "responded" }),
    ], []);
    expect(JSON.stringify(result)).not.toContain("Private Person");
    expect(result.insights.map(item => item.answered)).toEqual([true, null]);
  });
  it("needs three different viewers before something is a topic", () => {
    const repeated = [1, 2, 3, 4].map(() => comment("Solar panels?", { author: "Same viewer" }));
    expect(commentInsights(repeated, []).topics).toEqual([]);
  });
  it("prefers the phrase over its words, counts plurals together and finds covering titles", () => {
    const items = ["What size battery bank do you run?", "Battery banks scare me", "Is the battery bank heavy?"]
      .map(text => comment(text));
    const [topic, ...rest] = commentInsights(items, ["Our new truck", "Battery Bank Upgrade, Explained"]).topics;
    expect(rest).toEqual([]);
    expect(topic).toMatchObject({ phrase: "battery bank", viewers: 3, asks: 2, covered: "Battery Bank Upgrade, Explained" });
    expect(topic!.threadIds).toHaveLength(3);
    expect(commentInsights(items, ["Battery box"]).topics[0]!.covered).toBeNull();
  });
});
