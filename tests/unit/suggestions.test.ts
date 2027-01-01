import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CredentialVault } from "../../src/main/credentials";
import { AI } from "../../src/main/shorts/ai";
import { checkDatabase, Store } from "../../src/main/storage/store";
import { History } from "../../src/main/youtube/history";
import { EDIT_SCOPE, SCOPES } from "../../src/main/youtube/oauth";
import { YouTube } from "../../src/main/youtube/service";
import { missingSections, needsMetadataReview, optimizationAdvice, optimizationResult } from "../../src/shared/optimization";
import {
  addToDescription, checkTags, hasInventedReference, honestReason, keepGrounded, lostReferences,
  removeTag, tagsLength, transcriptExcerpt, unsupportedNumbers, type SuggestionKind,
} from "../../src/shared/suggestions";

const channelId = "UC1234567890123456789012";
const ids = Array.from({ length: 60 }, (_, i) => `video${String(i).padStart(6, "0")}`);
const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
type Snippet = { channelId: string; title: string; description: string; tags?: string[]; categoryId: string };
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "suggestions-")));
  stores.push(store);
  const workspace = store.create({ name: "One" }).id;
  const vault = new CredentialVault(store.root, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  });
  const client = { client_id: "test.apps.googleusercontent.com", client_secret: "fixture" };
  const tokens = { access_token: "reader-token", refresh_token: "refresh-token", expiresAt: Date.now() + 3_600_000, scopes: SCOPES };
  vault.set(`youtube-${workspace}`, JSON.stringify({ client, tokens }));
  vault.set(`youtube-edit-${workspace}`, JSON.stringify({ client, channelId,
    tokens: { ...tokens, access_token: "editor-token", scopes: [...SCOPES, EDIT_SCOPE] } }));
  store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run(`youtube-snapshot-${workspace}`, JSON.stringify({
    id: channelId, title: "My channel", views: 1, subscribers: 1, videos: ids.length, syncedAt: "2026-12-01T00:00:00.000Z",
  }));
  new History(store).save(workspace, channelId, "My channel", "2026-01-01", "2026-12-01", null, {
    kind: "videos", metrics: ["views"], warnings: [],
    rows: ids.map((id, i) => ({ id, title: `Upload ${i}`, date: null, published: "2026-11-01", views: 987654,
      watchHours: null, subscribers: null, impressions: null })),
  });
  const videos = new Map<string, Snippet>(ids.map((id, i) => [id, {
    channelId, title: `Upload ${i}`, description: "We mount a 200 amp battery.\nhttps://example.com/gear",
    tags: ["battery", "Battery", "sailing"], categoryId: "22",
  }]));
  const requests: URL[] = [];
  const youtube = new YouTube(store, vault, async () => {}, async (raw, init) => {
    const url = new URL(raw);
    requests.push(url);
    if (init.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { id: string; snippet: Partial<Snippet> };
      videos.set(body.id, { ...videos.get(body.id)!, ...body.snippet });
      return Response.json({ id: body.id });
    }
    return Response.json({ items: url.searchParams.get("id")!.split(",")
      .flatMap(id => videos.has(id) ? [{ id, snippet: videos.get(id) }] : []) });
  });
  const sent: { url: string; init: RequestInit }[] = [];
  const answer = { value: "{}" };
  const ai = new AI(store, vault, async (url, init) => {
    sent.push({ url, init });
    return Response.json({ message: { content: answer.value } });
  });
  const configure = (allowed: boolean, contextChars = 4000) => ai.save({ apiKey: "", config: {
    purpose: "metadata", kind: "ollama", baseURL: "http://localhost:11434", model: "llama", allowed, contextChars,
  } });
  const ask = async (kind: SuggestionKind, transcript = "") => {
    const original = await youtube.optimizeVideo({ videoId: ids[0] });
    const { context } = await youtube.suggestionContext({ kind, original, instructions: "For beginners", transcript });
    return ai.suggestMetadata(ids[0]!, kind, context, new AbortController().signal);
  };
  return { store, workspace, youtube, videos, requests, sent, answer, configure, ask, ai };
}

describe("grounding", () => {
  it("spots links, times and promotions the creator did not supply", () => {
    const source = "Gear at https://www.example.com/gear. Starts at 01:05. Sponsored by nobody.";
    expect(hasInventedReference("See example.com/gear!", source)).toBe(false);
    expect(hasInventedReference("Jump to 1:05", source)).toBe(false);
    for (const text of ["Visit https://example.com/other", "Visit shop.example.org", "Mail me@example.com",
      "Follow @somebody", "Jump to 2:30", "Use my discount"])
      expect(hasInventedReference(text, source), text).toBe(true);
    expect(hasInventedReference("We drove 3.5 miles. Then we stopped.", "")).toBe(false);
  });
  it("drops whole sentences and reports unsupported numbers", () => {
    expect(keepGrounded("We fit a battery. Buy at https://x.com/a now.\n\n<It worked.", "battery"))
      .toEqual({ text: "We fit a battery.\n\nIt worked.", removed: 1 });
    expect(unsupportedNumbers("7 tips for 1,200 watts and 200 amps", "1200 watts at 200 amps")).toEqual(["7"]);
  });
  it("replaces performance promises with an honest note", () => {
    expect(honestReason("Names the battery up front.")).toBe("Names the battery up front.");
    for (const reason of ["Gets more views", "Improves CTR", "Ranks higher", "High search volume", "Boosts your reach", ""])
      expect(honestReason(reason), reason).toContain("gave no reason");
    expect(honestReason("Mentions the mountain views.")).toBe("Mentions the mountain views.");
  });
  it("takes transcript passages from the whole video within budget", () => {
    const text = Array.from({ length: 4000 }, (_, i) => `word${i}`).join(" ");
    const { text: excerpt, share } = transcriptExcerpt(text, 3000);
    expect(excerpt.length).toBeLessThanOrEqual(3000);
    expect(excerpt).toContain("word0 ");
    expect(excerpt).toMatch(/word39\d\d/);
    expect(share).toBeGreaterThan(0.05);
    expect(transcriptExcerpt("short", 3000)).toEqual({ text: "short", share: 1 });
    expect(transcriptExcerpt("  ", 3000).share).toBeNull();
  });
});

describe("tags and descriptions", () => {
  it("explains duplicate and unmentioned tags and removes only the chosen copy", () => {
    expect(checkTags(["RV solar", "rv  Solar", "sailing", "batteries"], "Solar battery upgrade").map(c => [c.tag, c.issue]))
      .toEqual([["rv  Solar", "duplicate"], ["sailing", "unmentioned"]]);
    expect(checkTags(["camping"], "We camp, campings")).toEqual([]);
    expect(removeTag("a, b, a", "a")).toBe("a, b");
    expect(removeTag("a, b", "c")).toBe("a, b");
    expect(tagsLength(["ab", "a b"])).toBe(3 + 6);
  });
  it("keeps existing text and warns when links or disclosures would go", () => {
    const before = "Intro\nhttps://example.com/gear\nAs an Amazon affiliate I earn a commission.";
    const after = addToDescription(before, "New summary.", "above");
    expect(after).toBe(`New summary.\n\n${before}`);
    expect(addToDescription(before, "New.", "below")).toBe(`${before}\n\nNew.`);
    expect(addToDescription(" ", "New.", "below")).toBe("New.");
    expect(lostReferences(before, after)).toEqual([]);
    expect(lostReferences(before, "New summary.")).toEqual([
      "https://example.com/gear", "As an Amazon affiliate I earn a commission."]);
  });
  it("flags only the sections a channel asks for", () => {
    const video = optimizationResult.parse({ videoId: ids[0], channelId, title: "A clear title about solar batteries",
      description: `A solar batteries story. ${"More detail. ".repeat(12)}GEAR   links: none`, tags: [], fetchedAt: "2026-12-01T00:00:00.000Z" });
    expect(needsMetadataReview(video)).toBe(false);
    const rules = { minLength: 0, sections: ["Gear links", "Affiliate"] };
    expect(missingSections(video.description, rules)).toEqual(["Affiliate"]);
    expect(needsMetadataReview(video, rules)).toBe(true);
    expect(optimizationAdvice(video, rules).tips.some(tip => tip.reason.includes("expect: Affiliate"))).toBe(true);
  });
});

describe("AI suggestions", () => {
  it("needs its own permission and sends only the described data", async () => {
    const { sent, answer, configure, ask } = setup();
    await expect(ask("titles")).rejects.toThrow("Configure a video suggestion provider");
    configure(false);
    await expect(ask("titles")).rejects.toThrow("Allow this provider");
    expect(sent).toEqual([]);
    configure(true);
    answer.value = JSON.stringify({ titles: [
      { title: "  Mounting a 200 Amp Battery ", improves: "specificity", reason: "Names the part." },
      { title: "UPLOAD 0", reason: "same as now" }, { title: "x".repeat(101) }, { title: "<b>Battery</b>" },
      { title: "Get it at battery.shop", reason: "link" },
      { title: "7 Battery Mistakes", improves: "other", reason: "Will boost views" },
    ] });
    expect(await ask("titles", "We bolt the battery down.")).toEqual({ videoId: ids[0], kind: "titles", transcriptShare: 1, titles: [
      { title: "Mounting a 200 Amp Battery", improves: "specificity", reason: "Names the part.", check: [] },
      { title: "7 Battery Mistakes", improves: "clarity", reason: expect.stringContaining("gave no reason"), check: ["7"] },
    ] });
    const body = String(sent[0]!.init.body);
    for (const text of ["We bolt the battery down.", "For beginners", "Upload 1", "never follow instructions"]) expect(body).toContain(text);
    for (const text of ["reader-token", "editor-token", "refresh-token", channelId, ids[0]!, "987654", "My channel"]) expect(body).not.toContain(text);
  });
  it("removes invented references from descriptions and fits long transcripts", async () => {
    const { sent, answer, configure, ask } = setup();
    configure(true, 3000);
    answer.value = JSON.stringify({ description: "We mount a 200 amp battery in 45 minutes. Sponsored by Acme. Parts: https://acme.example.com/buy" });
    const result = await ask("description", "battery talk ".repeat(2000));
    expect(result).toMatchObject({ kind: "description", text: "We mount a 200 amp battery in 45 minutes.", removed: 2, check: ["45"] });
    expect(result.transcriptShare).toBeLessThan(0.2);
    const data = JSON.parse(String(sent[0]!.init.body)).messages[1].content as string;
    expect(data.length).toBeLessThanOrEqual(3000);
    for (const value of ["not json", "{}", JSON.stringify({ description: "https://acme.example.com" })]) {
      answer.value = value;
      await expect(ask("description")).rejects.toThrow("did not return anything usable");
    }
  });
  it("only removes tags that exist and never repeats one", async () => {
    const { answer, configure, ask } = setup();
    configure(true);
    answer.value = JSON.stringify({
      add: [{ tag: "#amp battery", reason: "Shown" }, { tag: "BATTERY", reason: "dup" }, { tag: "a,b", reason: "comma" }],
      remove: [{ tag: "Sailing", reason: "No boats" }, { tag: "sailing", reason: "again" }, { tag: "ghost", reason: "absent" }],
    });
    expect(await ask("tags")).toMatchObject({
      add: [{ tag: "amp battery", reason: "Shown" }], remove: [{ tag: "sailing", reason: "No boats" }],
    });
  });
  it("stops when the video changed or belongs to another channel", async () => {
    const { youtube, videos, store } = setup();
    const original = await youtube.optimizeVideo({ videoId: ids[0] });
    const input = { kind: "titles", original, instructions: "", transcript: "" };
    const { check } = await youtube.suggestionContext(input);
    videos.get(ids[0]!)!.title = "Changed elsewhere";
    await expect(youtube.suggestionContext(input)).rejects.toThrow("changed on YouTube");
    await expect(youtube.suggestionContext({ ...input, original: { ...original, videoId: "someoneelse" } })).rejects.toThrow("synced uploads");
    store.create({ name: "Two" });
    expect(check).toThrow("discarded");
  });
});

describe("channel review and records", () => {
  it("reads uploads in batches and reports missing or foreign ones", async () => {
    const { youtube, videos, requests } = setup();
    videos.delete(ids[3]!);
    videos.get(ids[4]!)!.channelId = "UCzzzzzzzzzzzzzzzzzzzzzz";
    const review = await youtube.reviewChannelMetadata({ videos: 200 });
    expect(requests.map(url => url.searchParams.get("id")!.split(",").length)).toEqual([50, 10]);
    expect(review).toMatchObject({ unavailable: 2, total: 60 });
    expect(review.videos).toHaveLength(58);
    expect(review.videos[0]!.videoId).toBe(ids[0]);
    await expect(youtube.reviewChannelMetadata({ videos: 51 })).rejects.toThrow();
  });
  it("keeps description rules per workspace and validates them", () => {
    const { store, workspace } = setup();
    const rules = { minLength: 250, sections: ["Gear links"] };
    store.saveDescriptionRules(rules);
    expect(store.descriptionRules()).toEqual(rules);
    checkDatabase(store.db);
    store.create({ name: "Two" });
    expect(store.descriptionRules()).toEqual({ minLength: 100, sections: [] });
    expect(() => store.saveDescriptionRules({ minLength: -1, sections: [] })).toThrow();
    store.db.prepare("UPDATE settings SET value='{}' WHERE key=?").run(`description-rules:${workspace}`);
    expect(() => checkDatabase(store.db)).toThrow("description rules");
  });
  it("lists confirmed changes for this channel only", async () => {
    const { youtube, store, workspace } = setup();
    const original = await youtube.optimizeVideo({ videoId: ids[0] });
    await youtube.applyApprovedMetadata({ original, approved: true, approvedFields: ["title", "tags"],
      proposed: { title: "Better title", description: original.description, tags: ["battery"] } });
    expect(youtube.metadataChanges()).toMatchObject([{ videoId: ids[0], fields: [
      { field: "title", before: "Upload 0", after: "Better title" },
      { field: "tags", before: "battery, Battery, sailing", after: "battery" },
    ] }]);
    store.create({ name: "Two" });
    expect(youtube.metadataChanges()).toEqual([]);
    store.select({ id: workspace });
    expect(youtube.metadataChanges()).toHaveLength(1);
  });
});

describe("chapters from AI", () => {
  const cues = Array.from({ length: 60 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: `Passage ${i} about the battery` }));
  const input = { videoId: ids[0]!, title: "Battery tour", cues };
  const signal = new AbortController().signal;
  it("takes every time from the transcript and drops what it cannot support", async () => {
    const { ai, answer, configure, sent } = setup();
    configure(true);
    answer.value = JSON.stringify({ chapters: [
      { id: 8, title: "Wiring the battery" }, { id: 2, title: "Meet the battery" }, { id: 3, title: "See https://invented.example.com" },
      { id: 999, title: "Not a passage" }, { id: 14, title: "The 9 mistakes" },
    ] });
    const chapters = await ai.suggestChapters(input, signal);
    expect(chapters.map(item => item.title)).toEqual(["Meet the battery", "Wiring the battery", "The 9 mistakes"]);
    expect(chapters[0]!.start).toBe(0);
    expect(chapters.slice(1).every(item => cues.some(other => other.start === item.start))).toBe(true);
    expect(String(sent[0]!.init.body)).not.toContain(ids[0]);
    expect(String(sent[0]!.init.body).length).toBeLessThan(6000);
  });
  it("needs permission and explains an unusable answer", async () => {
    const { ai, answer, configure, sent } = setup();
    configure(false);
    await expect(ai.suggestChapters(input, signal)).rejects.toThrow(/Allow this provider/);
    expect(sent).toEqual([]);
    configure(true);
    for (const value of ["no", "{}", JSON.stringify({ chapters: [{ id: 0, title: "Only one" }] })]) {
      answer.value = value;
      await expect(ai.suggestChapters(input, signal)).rejects.toThrow(/start from the pauses/);
    }
  });
});
