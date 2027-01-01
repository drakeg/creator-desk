import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDatabase, Store } from "../../src/main/storage/store";
import { readChangeResults, readEvidence } from "../../src/main/youtube/evidence";
import { History } from "../../src/main/youtube/history";
import { ReachCache, reachHash } from "../../src/main/youtube/reach-cache";
import { RetentionCache } from "../../src/main/youtube/retention-cache";
import type { ReachRow } from "../../src/shared/reach";
import {
  changeResult, clickEvidence, evidenceFocus, openingEvidence, pacificDay, shiftDay, videosToReview,
  type EvidenceVideo, type ReachTotals,
} from "../../src/shared/evidence";

const video = (id: string, ctr: number | null, impressions: number | null = 1000, durationSeconds: number | null = 600): EvidenceVideo =>
  ({ id, title: id, ctr, impressions, durationSeconds });
const peers = [3, 4, 5, 6, 7].map((ctr, i) => video(`peer${i}`, ctr));

describe("click-through comparison", () => {
  it("uses the middle of similar-length videos and a stated margin", () => {
    expect(clickEvidence(video("a", 3.7), peers)).toEqual(
      { ok: true, level: "lower", ctr: 3.7, typical: 5, impressions: 1000, peers: 5 });
    expect(clickEvidence(video("a", 3.75), peers)).toMatchObject({ level: "typical" });
    expect(clickEvidence(video("a", 6.25), peers)).toMatchObject({ level: "typical" });
    expect(clickEvidence(video("a", 6.3), peers)).toMatchObject({ level: "higher" });
  });
  it("never compares with itself, Shorts, unknown lengths or thin data", () => {
    expect(clickEvidence(video("peer0", 3), peers)).toMatchObject({ ok: false, reason: expect.stringContaining("Only 4") });
    expect(clickEvidence(video("a", 1, 1000, 30), peers)).toMatchObject({ ok: false, reason: expect.stringContaining("Only 0") });
    expect(clickEvidence(video("a", 1, 1000, null), peers)).toMatchObject({ ok: false, reason: expect.stringContaining("length") });
    expect(clickEvidence(video("a", 1, 499), peers)).toMatchObject({ ok: false, reason: expect.stringContaining("Under 500") });
    expect(clickEvidence(video("a", null), peers)).toMatchObject({ ok: false, ctr: null });
    expect(clickEvidence(video("a", 1), [...peers.slice(1), video("thin", 9, 499), video("none", null)]))
      .toMatchObject({ ok: false, reason: expect.stringContaining("Only 4") });
  });
});

describe("opening retention", () => {
  const curve = (relative: number, step = 0.01) => Array.from({ length: Math.round(1 / step) + 1 }, (_, i) => ({
    elapsedVideoTimeRatio: i * step, audienceWatchRatio: 1 - i * step, relativeRetentionPerformance: relative,
  }));
  it("reads the curve at 30 seconds and uses YouTube's own rating", () => {
    const reading = openingEvidence(curve(0.3), 400)!;
    expect(reading.watching).toBeCloseTo(0.925);
    expect(reading.level).toBe("lower");
    expect(openingEvidence(curve(0.5), 600)?.level).toBe("typical");
    expect(openingEvidence(curve(0.7), 600)?.level).toBe("higher");
  });
  it("gives nothing when the moment cannot be placed", () => {
    expect(openingEvidence(curve(0.3, 0.5), 600)).toBeNull();
    expect(openingEvidence([], 600)).toBeNull();
    expect(openingEvidence(curve(0.3).slice(20), 600)).toBeNull();
    expect(openingEvidence(curve(0.3), 45)).toBeNull();
    expect(openingEvidence(curve(0.3), null)).toBeNull();
  });
});

describe("before and after a change", () => {
  const day = "2026-06-15";
  const around = (before: number, after: number) => new Set([
    ...Array.from({ length: before }, (_, i) => shiftDay(day, -i - 1)),
    ...Array.from({ length: after }, (_, i) => shiftDay(day, i + 1)),
  ]);
  const totals = (days: string[], others: boolean): ReachTotals =>
    ({ impressions: days.length * 100, ctr: others ? 4 : days[0]! > day ? 6 : 3 });
  it("uses the longest equal window that is fully saved", () => {
    expect(changeResult(day, [], around(28, 28), totals)).toMatchObject({ status: "measured", days: 28, comparable: true,
      before: { ctr: 3 }, after: { ctr: 6 }, othersAfter: { ctr: 4 } });
    expect(changeResult(day, [], around(28, 20), totals)).toMatchObject({ status: "measured", days: 14 });
    expect(changeResult(day, [], around(7, 7), (days, others) => ({ ...totals(days, others), impressions: 10 })))
      .toMatchObject({ days: 7, comparable: false });
  });
  it("waits for reports, and never mixes two changes", () => {
    expect(changeResult(day, [], around(28, 3), totals)).toEqual({ status: "waiting", saved: 3, needed: 7 });
    expect(changeResult(day, [], around(5, 28), totals)).toMatchObject({ status: "unavailable", reason: expect.stringContaining("do not cover") });
    expect(changeResult(day, ["2026-06-18"], around(28, 28), totals)).toMatchObject({ status: "unavailable", reason: expect.stringContaining("Another change") });
    expect(changeResult(day, [day], around(28, 28), totals)).toMatchObject({ status: "unavailable" });
    expect(changeResult(day, ["2026-06-25"], around(28, 28), totals)).toMatchObject({ status: "measured", days: 7 });
  });
  it("places a change on YouTube's Pacific reporting day", () => {
    expect(pacificDay("2026-06-15T06:59:00.000Z")).toBe("2026-06-14");
    expect(pacificDay("2026-06-15T07:00:00.000Z")).toBe("2026-06-15");
    expect(pacificDay("2026-12-15T07:59:00.000Z")).toBe("2026-12-14");
  });
});

it("orders videos to review by measured impressions", () => {
  const item = (videoId: string, impressions: number, ctr: number) => {
    const clicks = clickEvidence(video(videoId, ctr, impressions), peers);
    return { videoId, title: videoId, clicks, opening: null, focus: evidenceFocus(clicks, null) };
  };
  expect(videosToReview([item("small", 600, 1), item("fine", 9000, 5), item("big", 5000, 2)]).map(v => v.videoId))
    .toEqual(["big", "small"]);
});

describe("saved records", () => {
  const stores: Store[] = [];
  afterEach(() => {
    for (const store of stores.splice(0)) { store.close(); rmSync(store.root, { recursive: true, force: true }); }
  });
  const channelId = "UC1234567890123456789012";
  const ids = Array.from({ length: 7 }, (_, i) => `video00000${i}`);
  function setup(days: number) {
    const store = new Store(mkdtempSync(join(tmpdir(), "evidence-")));
    stores.push(store);
    const workspaceId = store.create({ name: "One" }).id;
    new History(store).save(workspaceId, channelId, "My channel", "2026-05-01", "2026-06-30", null,
      { kind: "videos", metrics: ["views"], warnings: [], rows: ids.map((id, i) => ({
        id, title: `Upload ${i}`, date: null, published: "2026-05-01", views: 1, durationSeconds: 600,
        watchHours: null, subscribers: null, impressions: null })) });
    new ReachCache(store, channelId).publish(Array.from({ length: days }, (_, n) => {
      const day = shiftDay("2026-06-01", n);
      const rows: ReachRow[] = [...ids.map((id, i): ReachRow => [id, 100, i ? 5 : n < 15 ? 1 : 2]), [null, 50, 1]];
      return { rows, metadata: { workspaceId, channelId, jobId: "job", reportId: `r${n}`, day,
        startTime: `${day}T07:00:00Z`, endTime: `${shiftDay(day, 1)}T07:00:00Z`, createTime: "2026-07-01T00:00:00Z",
        downloadedAt: "2026-07-01T00:00:00Z", rowCount: rows.length, parts: 1, sha256: reachHash(rows) } };
    }));
    return store;
  }
  it("combines Reach and the newest curve for owned uploads only", () => {
    const store = setup(10);
    const points = Array.from({ length: 101 }, (_, i) => ({
      elapsedVideoTimeRatio: i / 100, audienceWatchRatio: 0.5, relativeRetentionPerformance: 0.2 }));
    const cache = new RetentionCache(store);
    cache.save({ channelId, videoId: ids[0]!, startDate: "2026-06-01", endDate: "2026-06-30" }, points);
    cache.save({ channelId, videoId: ids[0]!, startDate: "2026-05-01", endDate: "2026-05-31" },
      points.map(point => ({ ...point, relativeRetentionPerformance: 0.9 })));
    const evidence = readEvidence(store, channelId);
    expect(evidence).toMatchObject({ reach: { firstDay: "2026-06-01", lastDay: "2026-06-10", days: 10 }, curves: 1 });
    expect(evidence.videos).toHaveLength(7);
    expect(evidence.videos[0]).toMatchObject({ videoId: ids[0], focus: ["packaging", "opening"],
      clicks: { ctr: expect.closeTo(1), typical: expect.closeTo(5), impressions: 1000, peers: 6 }, opening: { endDate: "2026-06-30", level: "lower" } });
    checkDatabase(store.db);
    store.create({ name: "Two" });
    expect(readEvidence(store, channelId)).toEqual({ reach: null, curves: 0, videos: [] });
  });
  it("measures a recorded change against the rest of the channel", () => {
    const store = setup(30);
    const change = { id: "one", videoId: ids[0]!, at: "2026-06-15T20:00:00.000Z" };
    const [measured] = readChangeResults(store, channelId, [change], [change], item => item.id);
    expect(measured!.result).toMatchObject({ status: "measured", days: 14, comparable: true,
      before: { impressions: 1400, ctr: expect.closeTo(1) }, after: { impressions: 1400, ctr: expect.closeTo(2) },
      othersBefore: { impressions: 8400 }, othersAfter: { impressions: 8400 } });
  });
});
