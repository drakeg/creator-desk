import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, checkDatabase } from "../../src/main/storage/store";
import { auditCache, fetchAudit, saveAudit } from "../../src/main/youtube/channel-audit";
import type { Transport } from "../../src/main/youtube/http";
import {
  auditVideos, previousPeriod, sourceLabel, sourceShares, termsWithoutTitle, type AuditData,
} from "../../src/shared/channel-audit";

const channelId = "UC1234567890123456789012";
const query = { channelId, startDate: "2026-12-01", endDate: "2026-12-28" };
const signal = new AbortController().signal;
const id = (n: number) => `video${String(n).padStart(6, "0")}`;
const stores: Store[] = [];
afterEach(() => { for (const store of stores.splice(0)) { store.close(); rmSync(store.root, { recursive: true, force: true }); } });
const reports: Record<string, unknown[][]> = {
  "": [[1000, 5000, 12, 3]],
  insightTrafficSourceType: [["YT_SEARCH", 600, 3000], ["SUBSCRIBER", 400, 2000]],
  insightTrafficSourceDetail: [["rv solar", 50, 200], ["", 5, 1]],
  video: [[id(1), 900, 4500, 10, 2]],
};
const respond = (data: Record<string, unknown[][]>, seen: URLSearchParams[] = []): Transport => async raw => {
  const params = new URL(raw).searchParams;
  seen.push(params);
  const dimension = params.get("dimensions") ?? "";
  return Response.json({
    columnHeaders: [...(dimension ? [dimension] : []), ...params.get("metrics")!.split(",")].map(name => ({ name })),
    rows: data[dimension],
  });
};

it("reads both periods within YouTube's report limits", async () => {
  const seen: URLSearchParams[] = [];
  const data = await fetchAudit("token", query, respond(reports, seen), signal);
  expect(data).toMatchObject({ total: { views: 1000, gained: 12, lost: 3 }, terms: [["rv solar", 50, 200]], partial: false,
    previous: { startDate: "2026-11-03", endDate: "2026-11-30" } });
  expect(seen).toHaveLength(6);
  const of = (dimension: string) => seen.find(params => params.get("dimensions") === dimension)!;
  expect(of("insightTrafficSourceDetail").get("filters")).toBe("insightTrafficSourceType==YT_SEARCH");
  expect(Number(of("insightTrafficSourceDetail").get("maxResults"))).toBeLessThanOrEqual(25);
  expect(of("video").get("sort")).toBe("-views");
  expect(seen.every(params => !params.has("startIndex"))).toBe(true);
});
it("keeps missing reports empty and rejects malformed ones", async () => {
  expect(await fetchAudit("token", query, respond({}), signal)).toMatchObject({ total: null, sources: [], terms: [], videos: [], previous: { total: null } });
  const malformed: Record<string, unknown[][]>[] = [{ video: [["nope", 1, 1, 1, 1]] }, { video: [[id(1), 1, 1, -1, 1]] }, { "": [[1, 1, 1.5, 0]] }];
  for (const bad of malformed) await expect(fetchAudit("token", query, respond({ ...reports, ...bad }), signal)).rejects.toThrow(/invalid audit data/);
});
it("compares equal periods and never treats a new source as zero", () => {
  expect(previousPeriod({ startDate: "2026-03-01", endDate: "2026-03-01" })).toEqual({ startDate: "2026-02-28", endDate: "2026-02-28" });
  expect(sourceShares([["SHORTS", 75, 1], ["YT_SEARCH", 25, 1]], [["YT_SEARCH", 10, 1]])).toMatchObject([
    { code: "SHORTS", share: 0.75, viewsBefore: null, shareBefore: null }, { code: "YT_SEARCH", share: 0.25, viewsBefore: 10, shareBefore: 1 },
  ]);
  expect([sourceLabel("YT_SEARCH"), sourceLabel("NEW_SOURCE")]).toEqual(["YouTube search", "NEW_SOURCE"]);
});
it("compares subscriber rates only between similar videos with enough views", () => {
  const rows: AuditData["videos"] = [
    [id(1), 2000, 1, 60, 0], [id(2), 2000, 1, 2, 0], ...[3, 4, 5, 6].map(n => [id(n), 1000, 1, 10, 0] as AuditData["videos"][number]),
    [id(7), 50, 1, 5, 0], [id(8), 5000, 1, 0, 1],
  ];
  const videos = auditVideos(rows, rows.slice(0, 7).map(([video]) => ({ id: video, title: video, durationSeconds: 600 }))
    .concat([{ id: id(8), title: "Short", durationSeconds: 30 }]));
  expect(videos.map(video => video.level)).toEqual(["higher", "lower", null, null, null, null, null, null]);
  expect(videos[0]).toMatchObject({ perThousand: 30, typical: 10 });
  expect(videos[6]!.perThousand).toBeNull();
  expect(videos[7]).toMatchObject({ typical: null, perThousand: 0 });
  expect(auditVideos(rows, [])[0]).toMatchObject({ title: null, level: null });
});
it("lists searches no title answers", () => {
  expect(termsWithoutTitle([["rv solar panel", 5, 1], ["tow mirrors", 4, 1]], ["Our RV solar panels"]).map(([term]) => term)).toEqual(["tow mirrors"]);
});
it("fits large channels by dropping the least viewed videos, and validates saved audits", () => {
  const store = new Store(mkdtempSync(join(tmpdir(), "audit-")));
  stores.push(store);
  const workspace = store.create({ name: "One" });
  const volume = Array.from({ length: 23 }, (_, n) => [`SOURCE_${n}`, 12345678, 123456789] as [string, number, number]);
  const data: AuditData = {
    total: null, sources: volume, partial: false, previous: { startDate: "2026-11-03", endDate: "2026-11-30", total: null, sources: volume },
    terms: Array.from({ length: 25 }, (_, n) => [`${n} ${"long search term ".repeat(5)}`, 1234, 5678]),
    videos: Array.from({ length: 200 }, (_, n) => [id(n), 9999999 - n, 88888888, 77777, 6666]),
  };
  const saved = saveAudit(store, workspace.id, query, data);
  expect(saved.data.partial).toBe(true);
  expect(saved.data.videos.length).toBeGreaterThan(90);
  expect(saved.data.videos[0]).toEqual(data.videos[0]);
  expect(data.videos).toHaveLength(200);
  expect(auditCache.latest(store, workspace.id, channelId)).toEqual(saved);
  expect(auditCache.latest(store, workspace.id, `UC${"b".repeat(22)}`)).toBeNull();
  expect(checkDatabase(store.db)).toHaveLength(1);
  store.db.exec("UPDATE settings SET key=replace(key,'2026-12-28','2026-12-27') WHERE key LIKE 'audit:%'");
  expect(() => checkDatabase(store.db)).toThrow(/audit history is invalid/);
});
