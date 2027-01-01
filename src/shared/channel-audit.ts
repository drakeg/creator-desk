import { z } from "zod";
import { amount, audienceQuery, distinct, volumeRows, volumeShares, type VolumeRow } from "./audience";
import { median, SHORT_LENGTH_SECONDS } from "./competitors";
import { mentions } from "./keywords";
import { researchVideo } from "./research";

export const auditQuery = audienceQuery;
export type AuditQuery = z.infer<typeof auditQuery>;
/** YouTube returns at most this many videos and search terms in one report. */
export const AUDIT_VIDEOS = 200;
export const AUDIT_TERMS = 25;

const people = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const totals = z.object({ views: amount, minutes: amount, gained: people, lost: people }).strict();
export type AuditTotals = z.infer<typeof totals>;
const videoRow = z.tuple([researchVideo.shape.id, amount, amount, people, people]);
const termRow = z.tuple([z.string().min(1).max(200), amount, amount]);
const sources = volumeRows(40);
export const auditData = z.object({
  /** Null when YouTube returned no total. It is never assumed to be zero. */
  total: totals.nullable(),
  sources,
  /** What people typed into YouTube before watching: [term, views, minutes]. */
  terms: z.array(termRow).max(AUDIT_TERMS).refine(rows => distinct(rows, 1), "Duplicate search terms."),
  /** [video, views, minutes, subscribers gained, subscribers lost], most viewed first. */
  videos: z.array(videoRow).max(AUDIT_VIDEOS).refine(rows => distinct(rows, 1), "Duplicate videos."),
  /** True when the least viewed videos were left out. */
  partial: z.boolean(),
  /** The same number of days just before. */
  previous: z.object({
    startDate: z.iso.date(), endDate: z.iso.date(), total: totals.nullable(), sources,
  }).strict(),
}).strict();
export type AuditData = z.infer<typeof auditData>;
export const auditRecord = z.object({
  workspaceId: z.uuid(), query: auditQuery, fetchedAt: z.iso.datetime(), data: auditData,
}).strict();
export type AuditRecord = z.infer<typeof auditRecord>;

const DAY = 86_400_000;
export function previousPeriod({ startDate, endDate }: { startDate: string; endDate: string }) {
  const start = Date.parse(startDate);
  const days = (Date.parse(endDate) - start) / DAY + 1;
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
  return { startDate: iso(start - days * DAY), endDate: iso(start - DAY) };
}

const SOURCES: Record<string, string> = {
  ADVERTISING: "YouTube advertising", ANNOTATION: "Annotations", CAMPAIGN_CARD: "Campaign cards", END_SCREEN: "End screens",
  EXT_URL: "Other websites and apps", HASHTAGS: "Hashtag pages", LIVE_REDIRECT: "Live redirects",
  NO_LINK_EMBEDDED: "Embedded on other sites", NO_LINK_OTHER: "Direct or unknown", NOTIFICATION: "Notifications",
  PLAYLIST: "Playlists", PRODUCT_PAGE: "Product pages", PROMOTED: "YouTube promotion", RELATED_VIDEO: "Suggested videos",
  SHORTS: "Shorts feed", SHORTS_CONTENT_LINKS: "Links from Shorts", SOUND_PAGE: "Sound pages",
  SUBSCRIBER: "Home and subscriptions", VIDEO_REMIXES: "Shorts remixes", WATCH_WITH: "Watch With streams",
  YT_CHANNEL: "Channel pages", YT_OTHER_PAGE: "Other YouTube pages", YT_SEARCH: "YouTube search",
};
/** Sources YouTube adds later stay visible under its own name. */
export const sourceLabel = (code: string) => SOURCES[code] ?? code;
/** Shares of the returned rows now and in the period before. A source missing before is null, not 0%. */
export function sourceShares(now: VolumeRow[], before: VolumeRow[]) {
  const earlier = new Map(volumeShares(before).rows.map(row => [row.code, row]));
  return volumeShares(now).rows.map(row => ({
    ...row, viewsBefore: earlier.get(row.code)?.views ?? null, shareBefore: earlier.get(row.code)?.share ?? null,
  }));
}

/** Rates from fewer views swing too much to read. */
export const MIN_RATE_VIEWS = 200;
export const MIN_RATE_PEERS = 5;
const MIN_SUBSCRIBERS = 5;
const HIGH = 1.5;
const LOW = 0.5;
export interface AuditVideo {
  id: string; title: string | null; views: number; minutes: number; gained: number; lost: number;
  /** Subscribers gained for every 1,000 views, or null with too few views. */
  perThousand: number | null;
  typical: number | null;
  level: "higher" | "lower" | null;
}
/** Each video's subscribers per 1,000 views beside the channel's other videos of similar length. */
export function auditVideos(
  rows: AuditData["videos"], uploads: readonly { id: string; title: string; durationSeconds?: number | null | undefined }[],
): AuditVideo[] {
  const known = new Map(uploads.map(upload => [upload.id, upload]));
  const videos = rows.map(([id, views, minutes, gained, lost]) => {
    const seconds = known.get(id)?.durationSeconds ?? null;
    return { id, title: known.get(id)?.title ?? null, views, minutes, gained, lost,
      perThousand: views >= MIN_RATE_VIEWS ? gained / views * 1000 : null,
      length: seconds === null ? null : seconds <= SHORT_LENGTH_SECONDS ? "short" : "long" };
  });
  return videos.map(({ length, ...video }) => {
    const peers = length === null || video.perThousand === null ? [] : videos.filter(other =>
      other.id !== video.id && other.length === length && other.perThousand !== null);
    const typical = peers.length >= MIN_RATE_PEERS ? median(peers.map(peer => peer.perThousand!)) : null;
    const expected = typical === null ? 0 : typical * video.views / 1000;
    // One or two people either way is chance, so a flag needs a handful.
    const level = typical === null || typical <= 0 || video.perThousand === null ? null
      : video.perThousand >= typical * HIGH && video.gained >= MIN_SUBSCRIBERS ? "higher" as const
        : video.perThousand <= typical * LOW && expected >= MIN_SUBSCRIBERS ? "lower" as const : null;
    return { ...video, typical, level };
  });
}
/** Searches that already bring viewers, though no title says so. */
export const termsWithoutTitle = (terms: AuditData["terms"], titles: readonly string[]) =>
  terms.filter(([term]) => !titles.some(title => mentions(title, term)));
