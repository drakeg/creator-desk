import { z } from "zod";
import { researchVideo } from "./research";

export const MAX_COMPETITORS = 15;
export const COMPETITOR_VIDEOS = 25;
export const COMPETITOR_CHECKS_PER_DAY = 80;
/** Scheduled checks stop here, so the creator can always check something by hand. */
export const MANUAL_CHECK_RESERVE = 15;
/** Each check reads the channel, its uploads list and their statistics. */
export const UNITS_PER_CHECK = 3;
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

/** Measurements kept between checks. Views per hour is always the difference between two of them. */
export const MAX_POINTS = 4;
export const MAX_THUMBNAILS = 4;
export const THUMBNAIL_VIDEOS = 10;
const minute = z.number().int().nonnegative();
export const competitorTrack = z.object({
  workspaceId: z.uuid(),
  channelId,
  videos: z.array(z.object({
    id: competitorVideo.shape.id,
    /** Minutes since 1970 and the view count then, oldest first. */
    points: z.array(z.tuple([minute, z.number().int().nonnegative()])).max(MAX_POINTS),
    /** Fingerprints of the thumbnails seen, newest last. Images are never stored. */
    thumbnails: z.array(z.string().regex(/^[a-f0-9]{16}$/)).max(MAX_THUMBNAILS),
  }).strict()).max(COMPETITOR_VIDEOS),
}).strict();
export type CompetitorTrack = z.infer<typeof competitorTrack>;
export type TrackedVideo = CompetitorTrack["videos"][number];

export const MAX_COMPETITOR_EVENTS = 200;
export const competitorEvent = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  channelId,
  videoId: competitorVideo.shape.id,
  title: competitorVideo.shape.title,
  kind: z.enum(["upload", "breakout", "speed", "title", "thumbnail"]),
  /** When a check noticed it. The change itself happened some time before. */
  at: z.iso.datetime(),
  before: competitorVideo.shape.title.nullable(),
  views: z.number().int().nonnegative().nullable(),
  perHour: z.number().nonnegative().nullable(),
  ratio: z.number().nonnegative().nullable(),
  seen: z.boolean(),
}).strict();
export type CompetitorEvent = z.infer<typeof competitorEvent>;

export const CHECK_HOURS = [6, 12, 24] as const;
export const setCompetitorChecksInput = z.object({ hours: z.literal(CHECK_HOURS).nullable() }).strict();
export type SetCompetitorChecksInput = z.infer<typeof setCompetitorChecksInput>;
export const competitorCheckSetting = z.object({
  workspaceId: z.uuid(), hours: z.literal(CHECK_HOURS),
}).strict();
export interface CompetitorCheckState {
  hours: SetCompetitorChecksInput["hours"];
  checking: boolean;
  /** Stopped until the creator acts, for example when Google access was revoked. */
  paused: boolean;
  nextAt: string | null;
  error: string | null;
}

const MINUTE = 60_000;
/** Closer readings than this mostly measure rounding, not speed. */
export const MIN_RATE_MINUTES = 30;
export interface ViewRate { perHour: number; hours: number; gained: number }
/** Views gained per hour between the newest reading and the one before it. */
export function viewRate(points: TrackedVideo["points"], skip = 0): ViewRate | null {
  const usable = points.slice(0, points.length - skip);
  const latest = usable.at(-1);
  if (!latest) return null;
  const earlier = usable.slice(0, -1).filter(([at]) => latest[0] - at >= MIN_RATE_MINUTES).at(-1);
  // YouTube sometimes takes views away. That is a correction, not a speed.
  if (!earlier || latest[1] < earlier[1]) return null;
  const hours = (latest[0] - earlier[0]) / 60;
  const gained = latest[1] - earlier[1];
  return { perHour: gained / hours, hours, gained };
}
export function addReading(points: TrackedVideo["points"], at: string, views: number | null): TrackedVideo["points"] {
  const now = Math.floor(Date.parse(at) / MINUTE);
  const kept = points.filter(([time]) => time < now && now - time <= SNAPSHOT_DAYS * 1440);
  if (views === null) return kept;
  // A second check moments later replaces the last reading, so the useful gap is not lost.
  const last = kept.at(-1);
  const base = last && now - last[0] < MIN_RATE_MINUTES && kept.length > 1 ? kept.slice(0, -1) : kept;
  return [...base, [now, views] as [number, number]].slice(-MAX_POINTS);
}

/** Bits that may differ when YouTube re-encodes the same picture. */
const SAME_PICTURE_BITS = 10;
export function samePicture(a: string, b: string): boolean {
  let different = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let bits = 0;
  while (different) { bits += Number(different & 1n); different >>= 1n; }
  return bits <= SAME_PICTURE_BITS;
}
/** One bit per neighbouring pair in a 9 by 8 picture, from 32-bit pixels. */
export function pictureFingerprint(pixels: Uint8Array): string | null {
  if (pixels.length !== 9 * 8 * 4) return null;
  const light = (i: number) => pixels[i * 4]! + pixels[i * 4 + 1]! * 2 + pixels[i * 4 + 2]!;
  let bits = 0n;
  for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++)
    bits = (bits << 1n) | (light(row * 9 + column) > light(row * 9 + column + 1) ? 1n : 0n);
  return bits.toString(16).padStart(16, "0");
}

/** A rate has to double, on real numbers, before it counts as speeding up. */
export const SPEED_RATIO = 2;
export const SPEED_MIN_GAIN = 100;
const SPEED_REPEAT_DAYS = 7;
const UPLOAD_SLACK = 86_400_000;
type NewEvent = Omit<CompetitorEvent, "id" | "workspaceId" | "channelId" | "seen">;
/** What changed between two checks of one channel. A first check is only a starting point. */
export function competitorChanges(
  before: NonNullable<CompetitorRecord["snapshot"]> | null, after: NonNullable<CompetitorRecord["snapshot"]>,
  trackBefore: readonly TrackedVideo[], track: readonly TrackedVideo[], recent: readonly CompetitorEvent[],
): NewEvent[] {
  if (!before) return [];
  const events: NewEvent[] = [];
  const known = (id: string, kind: CompetitorEvent["kind"]) =>
    recent.find(event => event.videoId === id && event.kind === kind);
  for (const video of after.videos) {
    const old = before.videos.find(item => item.id === video.id);
    const readings = track.find(item => item.id === video.id);
    const rate = readings ? viewRate(readings.points) : null;
    const comparison = compareVideo(video, after.videos, after.fetchedAt);
    const add = (kind: CompetitorEvent["kind"], previous: string | null = null) => events.push({
      videoId: video.id, title: video.title, kind, at: after.fetchedAt, before: previous,
      views: video.views, perHour: rate?.perHour ?? null, ratio: comparison.ok ? comparison.ratio : null,
    });
    if (!old) {
      // Older uploads can reappear when a newer one is deleted.
      if (Date.parse(video.publishedAt) > Date.parse(before.fetchedAt) - UPLOAD_SLACK) add("upload");
      continue;
    }
    if (old.title !== video.title) add("title", old.title);
    const pictures = trackBefore.find(item => item.id === video.id)?.thumbnails ?? [];
    const picture = readings?.thumbnails.at(-1);
    // Returning to an earlier picture is usually YouTube's own thumbnail test, so it is not repeated.
    if (picture && pictures.length && !pictures.some(item => samePicture(item, picture))) add("thumbnail");
    if (comparison.ok && comparison.ratio >= BREAKOUT_RATIO && !known(video.id, "breakout")) {
      const earlier = compareVideo(old, before.videos, before.fetchedAt);
      if (!earlier.ok || earlier.ratio < BREAKOUT_RATIO) add("breakout");
    }
    const earlier = readings ? viewRate(readings.points, 1) : null;
    const last = known(video.id, "speed");
    if (rate && earlier && rate.gained >= SPEED_MIN_GAIN && rate.perHour >= earlier.perHour * SPEED_RATIO &&
        (!last || Date.parse(after.fetchedAt) - Date.parse(last.at) > SPEED_REPEAT_DAYS * DAY)) add("speed");
  }
  return events;
}

export const competitorList = z.object({
  channels: z.array(competitorRecord).max(MAX_COMPETITORS),
  /** By video ID, for videos with two usable readings. */
  rates: z.record(z.string(), z.object({
    perHour: z.number().nonnegative(), hours: z.number().positive(), gained: z.number().int().nonnegative(),
  }).strict()),
  /** Newest first. */
  events: z.array(competitorEvent).max(MAX_COMPETITOR_EVENTS),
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
