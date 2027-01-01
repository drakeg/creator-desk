import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, checkDatabase } from "../../src/main/storage/store";
import { Backups } from "../../src/main/storage/backups";
import { Competitors, type PublicReader } from "../../src/main/youtube/competitors";
import { CompetitorChecks } from "../../src/main/youtube/competitor-checks";
import { CoreError } from "../../src/shared/contracts";
import { GoogleError } from "../../src/main/youtube/http";
import {
  addReading, compareVideo, median, parseChannelReference, pictureFingerprint, rankCompetitorVideos, samePicture, viewRate,
  type CompetitorVideo,
} from "../../src/shared/competitors";

const OWN = "UC0000000000000000000000";
const RIVAL = "UC1111111111111111111111";
const fetchedAt = "2026-12-28T00:00:00.000Z";
const day = (age: number) => new Date(Date.parse(fetchedAt) - age * 86_400_000).toISOString();
const video = (n: number, change: Partial<CompetitorVideo> = {}): CompetitorVideo => ({
  id: `video${String(n).padStart(6, "0")}`, title: `Upload ${n}`,
  publishedAt: day(10 + n), views: 100, durationSeconds: 600, ...change,
});

describe("channel references", () => {
  it("accepts IDs, handles and YouTube channel links only", () => {
    expect(parseChannelReference(` ${RIVAL} `)).toEqual({ id: RIVAL });
    expect(parseChannelReference(`https://www.youtube.com/channel/${RIVAL}/videos`)).toEqual({ id: RIVAL });
    expect(parseChannelReference("@RV.creator")).toEqual({ handle: "RV.creator" });
    expect(parseChannelReference("youtube.com/@rv-creator?si=x")).toEqual({ handle: "rv-creator" });
    for (const bad of ["", "RV creator", "UC123", "https://youtu.be/abcdefghijk",
      "https://www.youtube.com/watch?v=abcdefghijk", `https://evil.example/channel/${RIVAL}`,
      "https://youtube.com.evil.example/@rv-creator", "https://www.youtube.com/%E0%A4%A", "@a b"])
      expect(parseChannelReference(bad), bad).toBeNull();
  });
});
describe("transparent comparison", () => {
  it("uses the median of comparable uploads and excludes the video itself", () => {
    expect(median([])).toBeNull();
    expect(median([4, 1, 3, 2])).toBe(2.5);
    const hit = video(9, { views: 900 });
    const peers = [1, 2, 3, 4, 5].map((n) => video(n, { views: n * 100 }));
    expect(compareVideo(hit, [hit, ...peers], fetchedAt))
      .toEqual({ ok: true, ratio: 3, baseline: 300, peers: 5 });
  });
  it("does not mix lengths, ages or unknown views into the baseline", () => {
    const hit = video(9, { views: 900 });
    const four = [1, 2, 3, 4].map((n) => video(n));
    for (const unusable of [
      video(5, { durationSeconds: 60 }), video(5, { views: null }),
      video(5, { publishedAt: day(400) }), video(5, { publishedAt: day(1) }),
    ]) expect(compareVideo(hit, [hit, ...four, unusable], fetchedAt)).toMatchObject({ ok: false });
    expect(compareVideo(hit, [hit, ...four, video(5)], fetchedAt)).toMatchObject({ ok: true });
  });
  it("explains why a ratio is unavailable instead of guessing", () => {
    const peers = [1, 2, 3, 4, 5].map((n) => video(n));
    const reason = (item: CompetitorVideo, all = peers) => {
      const result = compareVideo(item, all, fetchedAt);
      return result.ok ? null : result.reason;
    };
    expect(reason(video(9, { views: null }))).toMatch(/unavailable/);
    expect(reason(video(9, { durationSeconds: null }))).toMatch(/Length unavailable/);
    expect(reason(video(9, { publishedAt: day(1) }))).toMatch(/Too new/);
    expect(reason(video(9), peers.slice(0, 2))).toMatch(/Only 2 comparable/);
    expect(reason(video(9), peers.map((item) => ({ ...item, views: 0 })))).toMatch(/no views yet/);
  });
  it("ranks measured ratios first and never compares across channels", () => {
    const big = { workspaceId: OWN, channelId: RIVAL, title: "Big", addedAt: fetchedAt, snapshot: {
      fetchedAt, subscribers: null, videos: [1, 2, 3, 4, 5, 6].map((n) => video(n, { views: 1_000_000 })) } };
    const small = { ...big, channelId: OWN, title: "Small", snapshot: { ...big.snapshot,
      videos: [video(20, { views: 500 }), ...[21, 22, 23, 24, 25].map((n) => video(n)),
        video(26, { publishedAt: day(0) })] } };
    const ranked = rankCompetitorVideos([big, small, { ...big, snapshot: null }]);
    expect(ranked).toHaveLength(13);
    expect(ranked[0]).toMatchObject({ video: { id: "video000020" }, comparison: { ratio: 5 } });
    expect(ranked.at(-1)?.comparison.ok).toBe(false);
  });
});

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
    rmSync(store.root, { recursive: true, force: true });
  }
});
function setup(override: Partial<Record<string, (params: Record<string, string>) => unknown>> = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), "competitors-")));
  stores.push(store);
  const workspace = store.create({ name: "First" });
  const calls: string[] = [];
  const clock = { now: new Date(fetchedAt) };
  const responses: Record<string, (params: Record<string, string>) => unknown> = {
    channels: () => ({ items: [{
      id: RIVAL, snippet: { title: "Rival RV" }, statistics: { subscriberCount: "1200" },
      contentDetails: { relatedPlaylists: { uploads: "UUrival" } },
    }] }),
    playlistItems: () => ({ items: [1, 2, 3, 4].map((n) => ({ contentDetails: { videoId: video(n).id } })) }),
    videos: () => ({ items: [
      { id: video(1).id, snippet: { title: "One", channelId: RIVAL, publishedAt: day(11) },
        statistics: { viewCount: "0" }, contentDetails: { duration: "PT10M" } },
      { id: video(2).id, snippet: { title: "Hidden count", channelId: RIVAL, publishedAt: day(12) },
        statistics: {}, contentDetails: { duration: "PT45S" } },
      { id: video(3).id, snippet: { title: "Someone else", channelId: OWN, publishedAt: day(12) } },
      { id: video(4).id, snippet: { title: "Premiere", channelId: RIVAL, publishedAt: day(12),
        liveBroadcastContent: "upcoming" } },
    ] }),
    ...override as object,
  };
  const reader: PublicReader = {
    ownChannelId: OWN, assertCurrent: () => {},
    get: async (resource, params) => { calls.push(resource); return responses[resource]!(params); },
  };
  return { store, workspace, calls, clock, reader,
    competitors: new Competitors(store, async () => reader, () => clock.now) };
}
describe("watchlist", () => {
  it("adds a channel by handle and keeps zero views distinct from unavailable", async () => {
    let asked: Record<string, string> = {};
    const { competitors, calls, store } = setup({ channels: (params) => {
      asked = params;
      return { items: [{ id: RIVAL, snippet: { title: "Rival RV" },
        statistics: { subscriberCount: "1200", hiddenSubscriberCount: true },
        contentDetails: { relatedPlaylists: { uploads: "UUrival" } } }] };
    } });
    const result = await competitors.add({ channel: "@rivalrv" });
    expect(asked.forHandle).toBe("@rivalrv");
    expect(calls).toEqual(["channels", "playlistItems", "videos"]);
    expect(result.checksRemainingToday).toBe(79);
    expect(result.channels[0]?.snapshot).toMatchObject({ subscribers: null, videos: [
      { title: "One", views: 0, durationSeconds: 600 },
      { title: "Hidden count", views: null, durationSeconds: 45 },
    ] });
    expect(checkDatabase(store.db)).toHaveLength(1);
    await expect(competitors.add({ channel: RIVAL })).rejects.toThrow(/already/);
    await expect(competitors.add({ channel: OWN })).rejects.toThrow(/your connected channel/);
    await expect(competitors.add({ channel: "not a channel" })).rejects.toThrow();
  });
  it("handles missing channels and channels with no public uploads", async () => {
    const missing = setup({ channels: () => ({ pageInfo: { totalResults: 0 } }) });
    await expect(missing.competitors.add({ channel: RIVAL })).rejects.toThrow(/did not find/);
    expect(missing.competitors.list()).toMatchObject({ channels: [], checksRemainingToday: 79 });
    const empty = setup({ playlistItems: () => { throw new GoogleError(404, "playlistNotFound"); } });
    expect((await empty.competitors.add({ channel: RIVAL })).channels[0]?.snapshot?.videos).toEqual([]);
  });
  it("keeps the saved snapshot when a refresh fails or the channel changes", async () => {
    const { competitors, reader, store, workspace } = setup();
    const before = (await competitors.add({ channel: RIVAL })).channels;
    reader.assertCurrent = () => { throw new Error("changed"); };
    await expect(competitors.refresh({ channelId: RIVAL })).rejects.toThrow("changed");
    expect(competitors.list().channels).toEqual(before);
    store.create({ name: "Second" });
    expect(competitors.list()).toEqual({ channels: [], rates: {}, events: [], checksRemainingToday: 80 });
    await expect(competitors.refresh({ channelId: RIVAL })).rejects.toThrow(/not on this watchlist/);
    expect(() => competitors.remove({ channelId: RIVAL })).toThrow(/not on this watchlist/);
    store.select({ id: workspace.id });
    expect(competitors.remove({ channelId: RIVAL }).channels).toEqual([]);
  });
  it("limits daily checks before calling YouTube and resets the next UTC day", async () => {
    const { competitors, calls, clock } = setup();
    await competitors.add({ channel: RIVAL });
    for (let i = 0; i < 79; i++) await competitors.refresh({ channelId: RIVAL });
    calls.length = 0;
    await expect(competitors.refresh({ channelId: RIVAL })).rejects.toThrow(/limit of 80/);
    expect(calls).toEqual([]);
    clock.now = new Date("2026-12-29T00:00:01.000Z");
    expect((await competitors.refresh({ channelId: RIVAL })).checksRemainingToday).toBe(79);
  });
  it("clears public data after 30 days but keeps the channel on the list", async () => {
    const { competitors, clock } = setup();
    await competitors.add({ channel: RIVAL });
    clock.now = new Date(Date.parse(fetchedAt) + 31 * 86_400_000);
    expect(competitors.list().channels).toMatchObject([{ channelId: RIVAL, snapshot: null }]);
  });
  it("fits the largest legal response inside the settings limit", async () => {
    const ids = Array.from({ length: 25 }, (_, n) => video(n).id);
    const { competitors, store } = setup({
      playlistItems: () => ({ items: ids.map((videoId) => ({ contentDetails: { videoId } })) }),
      videos: () => ({ items: ids.map((id) => ({
        id, snippet: { title: "\"".repeat(200), channelId: RIVAL, publishedAt: day(5) } })) }),
    });
    const videos = (await competitors.add({ channel: RIVAL })).channels[0]!.snapshot!.videos;
    expect(videos.length).toBeGreaterThan(10);
    expect(checkDatabase(store.db)).toHaveLength(1);
  });
  it("round-trips through backup and rejects tampered records", async () => {
    const { competitors, store } = setup();
    const saved = (await competitors.add({ channel: RIVAL })).channels[0]!;
    const backups = new Backups(store);
    const path = join(store.root, "watch.creatorbackup");
    await backups.export(path);
    competitors.remove({ channelId: RIVAL });
    await backups.restore(backups.inspect(path).previewId);
    expect(competitors.list().channels).toEqual([saved]);
    store.db.prepare("UPDATE settings SET value=? WHERE key LIKE 'competitor:%'")
      .run(JSON.stringify({ ...saved, channelId: OWN }));
    expect(() => checkDatabase(store.db)).toThrow(/competitor channel is invalid/);
  });
});

describe("changes between checks", () => {
  const at = (minutes: number) => new Date(Date.parse(fetchedAt) + minutes * 60_000).toISOString();
  it("measures views per hour only from readings far enough apart", () => {
    let points = addReading([], at(0), 100);
    expect(viewRate(points)).toBeNull();
    points = addReading(points, at(10), 110);
    expect(viewRate(points)).toBeNull();
    points = addReading(points, at(120), 300);
    expect(viewRate(points)).toEqual({ perHour: 190 / (110 / 60), hours: 110 / 60, gained: 190 });
    // Checking again moments later must not turn a two-hour reading into a ten-minute one.
    points = addReading(points, at(125), 305);
    expect(viewRate(points)!.hours).toBeCloseTo(115 / 60);
    expect(viewRate(addReading(points, at(300), 200))).toBeNull();
    expect(addReading(points, at(60 * 24 * 31), null)).toEqual([]);
  });
  it("recognises the same picture after re-encoding, and a different one", () => {
    const picture = (shade: (x: number, y: number) => number) => pictureFingerprint(Uint8Array.from(
      { length: 9 * 8 * 4 }, (_, i) => shade(Math.floor(i / 4) % 9, Math.floor(i / 36))))!;
    const left = picture((x) => 250 - x * 20);
    expect(samePicture(left, picture((x, y) => 250 - x * 20 + (x + y) % 2))).toBe(true);
    expect(samePicture(left, picture((x) => x * 20))).toBe(false);
    expect(pictureFingerprint(new Uint8Array(4))).toBeNull();
  });
  function watch() {
    const uploads = [1, 2, 3, 4, 5, 6].map((n) => ({ ...video(n), picture: "0000000000000000" }));
    const context = setup({
      playlistItems: () => ({ items: uploads.map(({ id }) => ({ contentDetails: { videoId: id } })) }),
      videos: () => ({ items: uploads.map((item) => ({
        id: item.id, snippet: { title: item.title, channelId: RIVAL, publishedAt: item.publishedAt },
        statistics: { viewCount: String(item.views) }, contentDetails: { duration: "PT10M" } })) }),
    });
    context.reader.thumbnail = async (id) => uploads.find((item) => item.id === id)?.picture ?? null;
    const later = (hours: number) => { context.clock.now = new Date(context.clock.now.getTime() + hours * 3_600_000); };
    const kinds = async () => (await context.competitors.refresh({ channelId: RIVAL })).events.map((event) => event.kind);
    return { ...context, uploads, later, kinds };
  }
  it("treats the first check as a starting point, then records each change once", async () => {
    const { competitors, uploads, later, kinds, store } = watch();
    expect((await competitors.add({ channel: RIVAL })).events).toEqual([]);
    later(6);
    expect(await kinds()).toEqual([]);
    later(6);
    uploads[0]!.title = "A better title";
    uploads[1]!.picture = "ffffffffffffffff";
    uploads[2]!.views = 900;
    uploads.unshift({ ...video(50), publishedAt: new Date(Date.parse(fetchedAt) + 7 * 3_600_000).toISOString(), picture: "0000000000000000" });
    // 800 views in six hours after none at all is also a jump in speed.
    expect((await kinds()).sort()).toEqual(["breakout", "speed", "thumbnail", "title", "upload"]);
    const { events, rates } = competitors.list();
    expect(events.find((event) => event.kind === "title")).toMatchObject({ before: "Upload 1", title: "A better title", seen: false });
    expect(rates[video(3).id]).toMatchObject({ gained: 800, hours: 6 });
    later(6);
    // Going back to the first picture is what a thumbnail test looks like.
    uploads[2]!.picture = "0000000000000000";
    expect(await kinds()).toHaveLength(5);
    expect(competitors.markSeen().events.every((event) => event.seen)).toBe(true);
    expect(checkDatabase(store.db)).toHaveLength(1);
    expect(competitors.remove({ channelId: RIVAL })).toMatchObject({ events: [], rates: {} });
    expect(store.db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'competitor-track%' OR key LIKE 'competitor-event%'").get()?.n).toBe(0);
  });
  it("drops changes and readings after 30 days and rejects orphaned ones", async () => {
    const { competitors, uploads, later, kinds, store } = watch();
    await competitors.add({ channel: RIVAL });
    later(6);
    uploads[0]!.title = "Renamed";
    expect(await kinds()).toEqual(["title"]);
    store.db.prepare("UPDATE settings SET key=replace(key,?,?) WHERE key LIKE 'competitor-track:%'").run(RIVAL, OWN);
    expect(() => checkDatabase(store.db)).toThrow(/competitor channel is invalid/);
    store.db.prepare("UPDATE settings SET key=replace(key,?,?) WHERE key LIKE 'competitor-track:%'").run(OWN, RIVAL);
    later(31 * 24);
    expect(competitors.list()).toMatchObject({ events: [], rates: {}, channels: [{ snapshot: null }] });
  });
  it("checks on schedule only after opting in, tells the creator once, and survives failures", async () => {
    const { competitors, uploads, later, clock, calls, store, reader } = watch();
    await competitors.add({ channel: RIVAL });
    const told: string[][] = [];
    const checks = new CompetitorChecks(store, { state: () => ({ connected: true }) as never }, () => competitors,
      (operation) => operation(), (events) => told.push(events.map((event) => event.kind)), () => clock.now.getTime());
    later(100);
    calls.length = 0;
    await checks.tick();
    expect(calls).toEqual([]);
    checks.set({ hours: 12 });
    await checks.tick();
    expect(calls).toHaveLength(3);
    later(11);
    await checks.tick();
    expect(calls).toHaveLength(3);
    later(1);
    uploads[0]!.title = "Renamed";
    await checks.tick();
    expect(told).toEqual([["title"]]);
    later(12);
    const get = reader.get;
    reader.get = async () => { throw new CoreError("REMOTE_ERROR", "Offline."); };
    await checks.tick();
    expect(checks.state()).toMatchObject({ error: "Offline.", paused: false });
    reader.get = async () => { throw new GoogleError(401, "authError"); };
    later(1);
    await checks.tick();
    expect(checks.state()).toMatchObject({ paused: true, nextAt: null });
    reader.get = get;
    checks.set({ hours: 12 });
    await checks.tick();
    expect(checks.state()).toMatchObject({ error: null, paused: false, hours: 12 });
    expect(checkDatabase(store.db)).toHaveLength(1);
  });
  it("leaves some of the daily allowance for the creator", async () => {
    const { competitors, later, clock, store } = watch();
    await competitors.add({ channel: RIVAL });
    for (let i = 0; i < 65; i++) await competitors.refresh({ channelId: RIVAL });
    const checks = new CompetitorChecks(store, { state: () => ({ connected: true }) as never }, () => competitors,
      (operation) => operation(), undefined, () => clock.now.getTime());
    checks.set({ hours: 6 });
    later(7);
    await checks.tick();
    expect(competitors.list().checksRemainingToday).toBe(14);
    expect(checks.state().nextAt).toBeNull();
  });
});
