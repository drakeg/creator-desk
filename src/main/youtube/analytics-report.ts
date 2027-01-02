import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import { googleJSON, type Transport } from "./http";

const PAGE_SIZE = 200;
const MAX_PAGES = 3;
export interface ReportRequest {
  token: string; channelId: string; startDate: string; endDate: string;
  transport: Transport; signal: AbortSignal;
  /** Named in the message when YouTube's answer cannot be read. */
  name: string;
}
export const invalidReport = (name: string) => new CoreError("REMOTE_ERROR",
  `YouTube returned invalid ${name} data. Your saved ${name} history is unchanged.`);

/** One YouTube Analytics report, read by column name. Reads every page unless `top` asks for the first rows only. */
export async function analyticsReport(
  { token, channelId, startDate, endDate, transport, signal, name }: ReportRequest,
  dimensions: string[], metrics: string[],
  top?: { sort: string; maxResults?: number; filters?: string },
): Promise<unknown[][]> {
  const names = [...dimensions, ...metrics];
  const rows: unknown[][] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
    url.search = new URLSearchParams({
      ids: `channel==${channelId}`,
      startDate,
      endDate,
      metrics: metrics.join(","),
      ...(dimensions.length ? { dimensions: dimensions.join(",") } : {}),
      ...(top ? {
        sort: top.sort,
        ...(top.maxResults ? { maxResults: String(top.maxResults) } : {}),
        ...(top.filters ? { filters: top.filters } : {}),
      } : dimensions.length ? {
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
      ? names.map((column) => parsed.data.columnHeaders.findIndex((header) => header.name === column)) : [];
    if (!parsed.success || columns.includes(-1)) throw invalidReport(name);
    const received = parsed.data.rows ?? [];
    rows.push(...received.map((row) => columns.map((column) => row[column])));
    if (top || !dimensions.length || received.length < PAGE_SIZE) return rows;
  }
  throw invalidReport(name);
}
