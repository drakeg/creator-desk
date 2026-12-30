import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import {
  audienceData, audienceQuery, audienceRecord,
  type AudienceData, type AudienceQuery, type AudienceRecord,
} from "../../shared/audience";
import type { Store } from "../storage/store";
import { googleJSON, type Transport } from "./http";

const PAGE_SIZE = 200;
const MAX_PAGES = 3;
export const MAX_AUDIENCE_RECORDS = 12;
const MAX_CHARACTERS = 9900;

/** One report, read by column name and paged until YouTube returns a short page. */
async function report(
  token: string, query: AudienceQuery, transport: Transport, signal: AbortSignal,
  dimensions: string[], metrics: string[],
): Promise<unknown[][]> {
  const names = [...dimensions, ...metrics];
  const rows: unknown[][] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
    url.search = new URLSearchParams({
      ids: `channel==${query.channelId}`,
      startDate: query.startDate,
      endDate: query.endDate,
      metrics: metrics.join(","),
      ...(dimensions.length ? {
        dimensions: dimensions.join(","),
        // A stable order is required for consistent paging.
        sort: dimensions.join(","),
        maxResults: String(PAGE_SIZE),
        startIndex: String(page * PAGE_SIZE + 1),
      } : {}),
    }).toString();
    const parsed = z.object({
      columnHeaders: z.array(z.object({ name: z.string() })).length(names.length),
      rows: z.array(z.array(z.unknown()).length(names.length)).max(PAGE_SIZE).optional(),
    }).safeParse(await googleJSON(
      url.href, { headers: { Authorization: `Bearer ${token}` }, signal }, transport,
    ));
    const columns = parsed.success
      ? names.map((name) => parsed.data.columnHeaders.findIndex((header) => header.name === name)) : [];
    if (!parsed.success || columns.includes(-1)) throw invalidResponse();
    const received = parsed.data.rows ?? [];
    rows.push(...received.map((row) => columns.map((column) => row[column])));
    if (!dimensions.length || received.length < PAGE_SIZE) return rows;
  }
  throw invalidResponse();
}
const invalidResponse = () => new CoreError("REMOTE_ERROR",
  "YouTube returned invalid audience data. Your saved audience history is unchanged.");

export async function fetchAudience(
  token: string, input: AudienceQuery, transport: Transport, signal: AbortSignal,
): Promise<AudienceData> {
  const query = audienceQuery.parse(input);
  const volume = ["views", "estimatedMinutesWatched"];
  const read = (dimensions: string[], metrics: string[]) =>
    report(token, query, transport, signal, dimensions, metrics);
  const [total] = await read([], volume);
  const parsed = audienceData.safeParse({
    total: total ? { views: total[0], minutes: total[1] } : null,
    countries: await read(["country"], volume),
    devices: await read(["deviceType"], volume),
    subscribed: await read(["subscribedStatus"], volume),
    demographics: await read(["ageGroup", "gender"], ["viewerPercentage"]),
  });
  if (!parsed.success) throw invalidResponse();
  return parsed.data;
}

const keyOf = (workspaceId: string, { channelId, startDate, endDate }: AudienceQuery) =>
  `audience:${workspaceId}:${channelId}:${startDate}:${endDate}`;
function readRecords(db: DatabaseSync, prefix: string): { key: string; record: AudienceRecord }[] {
  return db.prepare("SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key")
    .all(`${prefix}%`).map((row) => {
      const key = String(row.key);
      let decoded: unknown;
      try { decoded = JSON.parse(String(row.value)); } catch { decoded = null; }
      const parsed = audienceRecord.safeParse(decoded);
      if (!parsed.success || keyOf(parsed.data.workspaceId, parsed.data.query) !== key)
        throw new CoreError("INVALID_BACKUP", "Saved audience history is invalid.");
      return { key, record: parsed.data };
    });
}
export function validateAudienceCache(db: DatabaseSync, workspaces: { id: string }[]) {
  const counts = new Map(workspaces.map((workspace) => [workspace.id, 0]));
  for (const { record } of readRecords(db, "audience:")) {
    const count = counts.get(record.workspaceId);
    if (count === undefined || count >= MAX_AUDIENCE_RECORDS)
      throw new CoreError("INVALID_BACKUP", "Saved audience history is invalid.");
    counts.set(record.workspaceId, count + 1);
  }
}
export function readAudience(store: Store, workspaceId: string, query: AudienceQuery): AudienceRecord | null {
  return readRecords(store.db, keyOf(workspaceId, audienceQuery.parse(query)))[0]?.record ?? null;
}
/** Keeps the most recently refreshed date ranges and drops the oldest beyond the limit. */
export function saveAudience(
  store: Store, workspaceId: string, query: AudienceQuery, data: AudienceData,
  now = new Date(),
): AudienceRecord {
  const record = audienceRecord.parse({ workspaceId, query, fetchedAt: now.toISOString(), data });
  const value = JSON.stringify(record);
  if (value.length > MAX_CHARACTERS)
    throw new CoreError("STORAGE_UNAVAILABLE", "This audience report is too large to save. Your saved history is unchanged.");
  store.transaction(() => {
    const key = keyOf(workspaceId, query);
    const older = readRecords(store.db, `audience:${workspaceId}:`)
      .filter((item) => item.key !== key)
      .sort((a, b) => b.record.fetchedAt.localeCompare(a.record.fetchedAt));
    for (const item of older.slice(MAX_AUDIENCE_RECORDS - 1))
      store.db.prepare("DELETE FROM settings WHERE key=?").run(item.key);
    store.db.prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(key, value);
  });
  return record;
}
