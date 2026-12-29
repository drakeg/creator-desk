import { z } from "zod";
import { researchVideo } from "./research";

export const MAX_COMPETITORS = 15;
export const COMPETITOR_VIDEOS = 25;
export const COMPETITOR_CHECKS_PER_DAY = 40;
/** YouTube's API policy limits how long public data may be kept without a refresh. */
export const SNAPSHOT_DAYS = 30;
/** Shorts can run up to three minutes; the public API does not label them. */
export const SHORT_LENGTH_SECONDS = 180;
export const MIN_BASELINE_VIDEOS = 5;
export const MIN_AGE_DAYS = 3;
export const AGE_WINDOW = 3;
export const BREAKOUT_RATIO = 2;
const DAY = 86_400_000;

const channelId = researchVideo.shape.channelId;
export const competitorVideo = z.object({
  id: researchVideo.shape.id,
  title: z.string().min(1).max(200),
  publishedAt: z.iso.datetime({ offset: true }),
  views: z.number().int().nonnegative().nullable(),
  durationSeconds: z.number().int().positive().nullable(),
}).strict();
export type CompetitorVideo = z.infer<typeof competitorVideo>;
export const competitorRecord = z.object({
  workspaceId: z.uuid(),
  channelId,
  title: z.string().min(1).max(250),
  addedAt: z.iso.datetime(),
  snapshot: z.object({
    fetchedAt: z.iso.datetime(),
    subscribers: z.number().int().nonnegative().nullable(),
    videos: z.array(competitorVideo).max(COMPETITOR_VIDEOS),
  }).strict().nullable(),
}).strict();
export type CompetitorRecord = z.infer<typeof competitorRecord>;
export const competitorList = z.object({
  channels: z.array(competitorRecord).max(MAX_COMPETITORS),
  checksRemainingToday: z.number().int().min(0).max(COMPETITOR_CHECKS_PER_DAY),
}).strict();
export type CompetitorList = z.infer<typeof competitorList>;

export type ChannelReference = { id: string } | { handle: string };
/** Accepts a channel ID, @handle, or youtube.com link to either. Nothing else is looked up. */
export function parseChannelReference(raw: string): ChannelReference | null {
  let text = raw.trim();
  if (/^(https?:\/\/)?((www|m)\.)?youtube\.com\//i.test(text)) {
    try {
      const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      text = (parts[0] === "channel" ? parts[1] : parts[0]) ?? "";
      if (!text.startsWith("@") && parts[0] !== "channel") return null;
    } catch {
      return null;
    }
  }
  if (channelId.safeParse(text).success) return { id: text };
  const handle = /^@([\p{L}\p{N}\p{M}._·-]{3,30})$/u.exec(text)?.[1];
  return handle ? { handle } : null;
}
export const addCompetitorInput = z.object({
  channel: z.string().trim().max(300).refine((value) => parseChannelReference(value) !== null,
    "Enter a channel ID, an @handle, or a youtube.com channel link."),
}).strict();
export const competitorIdInput = z.object({ channelId }).strict();

export type VideoLength = "short" | "long";
export const videoLength = (video: CompetitorVideo): VideoLength | null =>
  video.durationSeconds === null ? null
    : video.durationSeconds <= SHORT_LENGTH_SECONDS ? "short" : "long";
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
export type Comparison =
  | { ok: true; ratio: number; baseline: number; peers: number }
  | { ok: false; reason: string };
/** Compare one upload with the same channel's other recent uploads of similar length and age.
 * Views are cumulative, so age matching keeps old videos from winning just by being old.
 */
export function compareVideo(
  video: CompetitorVideo, all: CompetitorVideo[], fetchedAt: string,
): Comparison {
  const age = (item: CompetitorVideo) =>
    (Date.parse(fetchedAt) - Date.parse(item.publishedAt)) / DAY;
  const own = age(video);
  const length = videoLength(video);
  if (video.views === null) return { ok: false, reason: "View count unavailable" };
  if (length === null) return { ok: false, reason: "Length unavailable (live, upcoming or missing)" };
  if (own < MIN_AGE_DAYS) return { ok: false, reason: `Too new: under ${MIN_AGE_DAYS} days old when checked` };
  const peers = all.filter((item) => item.id !== video.id && item.views !== null &&
    videoLength(item) === length && age(item) >= MIN_AGE_DAYS &&
    age(item) >= own / AGE_WINDOW && age(item) <= own * AGE_WINDOW);
  if (peers.length < MIN_BASELINE_VIDEOS)
    return { ok: false, reason: `Only ${peers.length} comparable uploads; ${MIN_BASELINE_VIDEOS} needed` };
  const baseline = median(peers.map((item) => item.views!))!;
  if (baseline <= 0) return { ok: false, reason: "Comparable uploads have no views yet" };
  return { ok: true, ratio: video.views / baseline, baseline, peers: peers.length };
}
export interface RankedVideo {
  channel: CompetitorRecord;
  video: CompetitorVideo;
  comparison: Comparison;
  checkedAt: string;
}
/** Highest measured ratio first; videos without a fair baseline follow, newest first. */
export function rankCompetitorVideos(channels: CompetitorRecord[]): RankedVideo[] {
  return channels.flatMap((channel) => {
    const { snapshot } = channel;
    return snapshot ? snapshot.videos.map((video) => ({
      channel, video, checkedAt: snapshot.fetchedAt,
      comparison: compareVideo(video, snapshot.videos, snapshot.fetchedAt),
    })) : [];
  }).sort((a, b) =>
    (b.comparison.ok ? b.comparison.ratio : -1) - (a.comparison.ok ? a.comparison.ratio : -1) ||
    Date.parse(b.video.publishedAt) - Date.parse(a.video.publishedAt) ||
    a.video.id.localeCompare(b.video.id));
}
