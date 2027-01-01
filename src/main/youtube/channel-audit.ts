import {
  auditData, auditQuery, auditRecord, previousPeriod, AUDIT_TERMS, AUDIT_VIDEOS,
  type AuditData, type AuditQuery, type AuditRecord,
} from "../../shared/channel-audit";
import type { Store } from "../storage/store";
import { analyticsReport, invalidReport } from "./analytics-report";
import type { Transport } from "./http";
import { MAX_RANGE_CHARACTERS, RangeCache } from "./range-cache";

const VOLUME = ["views", "estimatedMinutesWatched"];
const WITH_SUBSCRIBERS = [...VOLUME, "subscribersGained", "subscribersLost"];
/** Six read-only Analytics reports. None of them use the YouTube Data API's daily quota. */
export async function fetchAudit(
  token: string, input: AuditQuery, transport: Transport, signal: AbortSignal,
): Promise<AuditData> {
  const query = auditQuery.parse(input);
  const before = previousPeriod(query);
  const read = (period: { startDate: string; endDate: string }, ...request: [string[], string[], Parameters<typeof analyticsReport>[3]?]) =>
    analyticsReport({ token, channelId: query.channelId, ...period, transport, signal, name: "audit" }, ...request);
  const total = async (period: { startDate: string; endDate: string }) => {
    const [row] = await read(period, [], WITH_SUBSCRIBERS);
    return row ? { views: row[0], minutes: row[1], gained: row[2], lost: row[3] } : null;
  };
  const now = { startDate: query.startDate, endDate: query.endDate };
  const sources = (period: typeof now) => read(period, ["insightTrafficSourceType"], VOLUME, { sort: "-views" });
  const terms = await read(now, ["insightTrafficSourceDetail"], VOLUME,
    { sort: "-views", maxResults: AUDIT_TERMS, filters: "insightTrafficSourceType==YT_SEARCH" });
  const videos = await read(now, ["video"], WITH_SUBSCRIBERS, { sort: "-views", maxResults: AUDIT_VIDEOS });
  const parsed = auditData.safeParse({
    total: await total(now),
    sources: await sources(now),
    // YouTube groups some searches under an empty name. They are not a term anyone can use.
    terms: terms.filter(([term]) => typeof term !== "string" || (term.trim() !== "" && term.length <= 200)),
    videos, partial: videos.length >= AUDIT_VIDEOS,
    previous: { ...before, total: await total(before), sources: await sources(before) },
  });
  if (!parsed.success) throw invalidReport("audit");
  return parsed.data;
}
export const auditCache = new RangeCache<AuditRecord>("audit", auditRecord);
export function saveAudit(
  store: Store, workspaceId: string, query: AuditQuery, data: AuditData, now = new Date(),
): AuditRecord {
  const record: AuditRecord = { workspaceId, query, fetchedAt: now.toISOString(), data: { ...data, videos: [...data.videos] } };
  // A saved row has a size limit, so the least viewed videos give way first.
  while (JSON.stringify(record).length > MAX_RANGE_CHARACTERS && record.data.videos.length) {
    record.data.videos.pop();
    record.data.partial = true;
  }
  return auditCache.save(store, record);
}
