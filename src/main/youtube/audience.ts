import {
  audienceData, audienceQuery, audienceRecord,
  type AudienceData, type AudienceQuery, type AudienceRecord,
} from "../../shared/audience";
import type { Store } from "../storage/store";
import { analyticsReport, invalidReport } from "./analytics-report";
import type { Transport } from "./http";
import { RangeCache } from "./range-cache";

export async function fetchAudience(
  token: string, input: AudienceQuery, transport: Transport, signal: AbortSignal,
): Promise<AudienceData> {
  const query = audienceQuery.parse(input);
  const volume = ["views", "estimatedMinutesWatched"];
  const read = (dimensions: string[], metrics: string[]) =>
    analyticsReport({ token, ...query, transport, signal, name: "audience" }, dimensions, metrics);
  const [total] = await read([], volume);
  const parsed = audienceData.safeParse({
    total: total ? { views: total[0], minutes: total[1] } : null,
    countries: await read(["country"], volume),
    devices: await read(["deviceType"], volume),
    subscribed: await read(["subscribedStatus"], volume),
    demographics: await read(["ageGroup", "gender"], ["viewerPercentage"]),
  });
  if (!parsed.success) throw invalidReport("audience");
  return parsed.data;
}
export const audienceCache = new RangeCache<AudienceRecord>("audience", audienceRecord);
export const readAudience = (store: Store, workspaceId: string, query: AudienceQuery): AudienceRecord | null =>
  audienceCache.read(store, workspaceId, audienceQuery.parse(query));
export const saveAudience = (
  store: Store, workspaceId: string, query: AudienceQuery, data: AudienceData, now = new Date(),
): AudienceRecord => audienceCache.save(store, { workspaceId, query, fetchedAt: now.toISOString(), data });
