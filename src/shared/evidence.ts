import { median, SHORT_LENGTH_SECONDS } from "./competitors";
import type { RetentionPoint } from "./retention";

/** How many of the newest saved Reach days are compared. */
export const EVIDENCE_DAYS = 28;
/** Click-through rates from fewer impressions swing too much to compare. */
export const MIN_IMPRESSIONS = 500;
export const MIN_PEERS = 5;
/** A difference smaller than a quarter of the usual rate is treated as normal variation. */
const LOW = 0.75;
const HIGH = 1.25;
/** YouTube's own 0–1 rating against similar-length videos, where 0.5 is the middle. */
const LOW_OPENING = 0.4;
const OPENING_SECONDS = 30;
/** Curve points further apart than this cannot place a moment in the video. */
const MAX_GAP = 0.05;
const DAY = 86_400_000;
/** Equal windows on each side of a change, longest first. */
export const RESULT_WINDOWS = [28, 14, 7] as const;

export interface ReachTotals { impressions: number | null; ctr: number | null }
export type ClickEvidence =
  | { ok: true; level: "lower" | "typical" | "higher"; ctr: number; typical: number; impressions: number; peers: number }
  | { ok: false; ctr: number | null; impressions: number | null; reason: string };
export interface OpeningEvidence {
  startDate: string; endDate: string;
  /** Share of the audience watching 30 seconds in. Replays can take it above 1. */
  watching: number;
  /** YouTube's rating at that moment against videos of similar length. */
  relative: number;
  level: "lower" | "typical" | "higher";
}
export type EvidenceFocus = "packaging" | "opening";
export interface VideoEvidence {
  videoId: string; title: string;
  clicks: ClickEvidence | null;
  opening: OpeningEvidence | null;
  focus: EvidenceFocus[];
}
export interface ChannelEvidence {
  reach: { firstDay: string; lastDay: string; days: number } | null;
  curves: number;
  videos: VideoEvidence[];
}

export interface EvidenceVideo extends ReachTotals { id: string; title: string; durationSeconds: number | null }
const lengthOf = (video: EvidenceVideo) => video.durationSeconds === null ? null
  : video.durationSeconds <= SHORT_LENGTH_SECONDS ? "short" : "long";

/** Compare a video's click-through rate with this channel's other videos of similar length. */
export function clickEvidence(video: EvidenceVideo, all: readonly EvidenceVideo[]): ClickEvidence {
  const { ctr, impressions } = video;
  const fail = (reason: string): ClickEvidence => ({ ok: false, ctr, impressions, reason });
  if (impressions === null || ctr === null) return fail("YouTube's saved reports have no click-through rate for it");
  if (impressions < MIN_IMPRESSIONS)
    return fail(`Under ${MIN_IMPRESSIONS} impressions, too few to compare`);
  const length = lengthOf(video);
  if (!length) return fail("The video's length is unknown, so it has no fair comparison");
  const peers = all.filter(item => item.id !== video.id && item.ctr !== null &&
    (item.impressions ?? 0) >= MIN_IMPRESSIONS && lengthOf(item) === length);
  if (peers.length < MIN_PEERS)
    return fail(`Only ${peers.length} of your other videos can be compared. ${MIN_PEERS} are needed`);
  const typical = median(peers.map(item => item.ctr!))!;
  if (typical <= 0) return fail("Your comparable videos have no recorded clicks");
  const ratio = ctr / typical;
  return {
    ok: true, ctr, typical, impressions, peers: peers.length,
    level: ratio < LOW ? "lower" : ratio > HIGH ? "higher" : "typical",
  };
}

/** Read the curve 30 seconds in. Null when the saved points are too sparse to place that moment. */
export function openingEvidence(
  points: readonly RetentionPoint[], durationSeconds: number | null,
): Pick<OpeningEvidence, "watching" | "relative" | "level"> | null {
  // In a video under a minute, 30 seconds is not its opening.
  if (!durationSeconds || durationSeconds < 60) return null;
  const position = OPENING_SECONDS / durationSeconds;
  const after = points.findIndex(point => point.elapsedVideoTimeRatio >= position);
  const right = points[after];
  const left = right?.elapsedVideoTimeRatio === position ? right : points[after - 1];
  if (!left || !right || right.elapsedVideoTimeRatio - left.elapsedVideoTimeRatio > MAX_GAP) return null;
  const span = right.elapsedVideoTimeRatio - left.elapsedVideoTimeRatio;
  const weight = span ? (position - left.elapsedVideoTimeRatio) / span : 0;
  const between = (key: "audienceWatchRatio" | "relativeRetentionPerformance") =>
    left[key] + (right[key] - left[key]) * weight;
  const relative = between("relativeRetentionPerformance");
  return {
    watching: between("audienceWatchRatio"), relative,
    level: relative < LOW_OPENING ? "lower" : relative > 1 - LOW_OPENING ? "higher" : "typical",
  };
}

export const evidenceFocus = (
  clicks: ClickEvidence | null, opening: OpeningEvidence | null,
): EvidenceFocus[] => [
  ...(clicks?.ok && clicks.level === "lower" ? ["packaging" as const] : []),
  ...(opening?.level === "lower" ? ["opening" as const] : []),
];
/** Videos with something to look at, the most-shown first. Impressions are measured, not a score. */
export const videosToReview = (videos: readonly VideoEvidence[]): VideoEvidence[] =>
  videos.filter(video => video.focus.length)
    .sort((a, b) => (b.clicks?.impressions ?? -1) - (a.clicks?.impressions ?? -1) ||
      a.title.localeCompare(b.title) || a.videoId.localeCompare(b.videoId));

/** YouTube's Reach days run midnight to midnight Pacific time. */
export function pacificDay(at: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(at));
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export const shiftDay = (day: string, by: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10);
const range = (from: string, count: number) => Array.from({ length: count }, (_, i) => shiftDay(from, i));

export type ChangeResult =
  | { status: "measured"; days: number; before: ReachTotals; after: ReachTotals;
      othersBefore: ReachTotals; othersAfter: ReachTotals; comparable: boolean }
  | { status: "waiting"; saved: number; needed: number }
  | { status: "unavailable"; reason: string };
/** Equal, fully saved windows either side of a change. The day of the change belongs to neither.
 * `totals` must return one video's figures, or every other video's when `others` is true. */
export function changeResult(
  changeDay: string, otherChangeDays: readonly string[], savedDays: ReadonlySet<string>,
  totals: (days: string[], others: boolean) => ReachTotals,
): ChangeResult {
  const saved = (days: string[]) => days.filter(day => savedDays.has(day)).length;
  const shortest = RESULT_WINDOWS[RESULT_WINDOWS.length - 1];
  const sides = (days: number) => ({
    before: range(shiftDay(changeDay, -days), days), after: range(shiftDay(changeDay, 1), days),
  });
  const mixed = (days: string[]) => otherChangeDays.some(day => days.includes(day));
  const nearest = sides(shortest);
  if (otherChangeDays.includes(changeDay) || mixed([...nearest.before, ...nearest.after]))
    return { status: "unavailable", reason: "Another change to this video is too close to tell them apart." };
  if (saved(nearest.before) < shortest)
    return { status: "unavailable", reason: `Reach reports do not cover the ${shortest} days before this change.` };
  for (const days of RESULT_WINDOWS) {
    const { before, after } = sides(days);
    if (saved(before) < days || saved(after) < days || mixed([...before, ...after])) continue;
    const own = { before: totals(before, false), after: totals(after, false) };
    return {
      status: "measured", days, ...own,
      othersBefore: totals(before, true), othersAfter: totals(after, true),
      comparable: [own.before, own.after].every(side =>
        side.ctr !== null && (side.impressions ?? 0) >= MIN_IMPRESSIONS),
    };
  }
  return { status: "waiting", saved: saved(nearest.after), needed: shortest };
}
