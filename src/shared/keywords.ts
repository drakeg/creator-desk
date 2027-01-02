import { z } from "zod";
import { stem, useful, words, type CommentTopic } from "./comment-insights";
import { median } from "./competitors";
import { researchVideo } from "./research";

export const MAX_KEYWORDS = 30;
/** One search returns at most this many results, so a rank beyond it is unknown. */
export const KEYWORD_RESULTS = 50;
export const KEYWORD_TOP = 10;
/** YouTube's API policy limits how long public data may be kept without a refresh. */
export const KEYWORD_DAYS = 30;
/** A move this small is ordinary shuffling between two searches. */
export const RANK_MOVE = 5;
const MAX_POINTS = 30;
const DAY = 86_400_000;

/** Search results differ by country, so each keyword is checked for one of these. */
export const REGIONS = [
  "US", "CA", "GB", "IE", "AU", "NZ", "ZA", "IN", "DE", "FR", "ES", "IT", "NL", "SE", "NO", "DK", "FI", "PL", "MX", "BR", "JP",
] as const;
export const normalizeKeyword = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export const keywordText = z.string().transform(normalizeKeyword).pipe(z.string()
  .min(2, "Enter a keyword of at least 2 characters.").max(100, "Keep the keyword under 100 characters."));
export const checkKeywordInput = z.object({ keyword: keywordText, region: z.enum(REGIONS) }).strict();
export type CheckKeywordInput = z.input<typeof checkKeywordInput>;
export const keywordIdInput = z.object({ id: z.uuid() }).strict();
export const trackKeywordInput = z.object({ id: z.uuid(), tracked: z.boolean() }).strict();
export type TrackKeywordInput = z.infer<typeof trackKeywordInput>;

const whole = z.number().int().nonnegative();
const position = z.number().int().min(1).max(KEYWORD_RESULTS);
export const keywordVideo = z.object({
  id: researchVideo.shape.id,
  title: z.string().min(1).max(200),
  channelTitle: z.string().min(1).max(250),
  publishedAt: z.iso.datetime({ offset: true }),
  views: whole.nullable(),
  subscribers: whole.nullable(),
  own: z.boolean(),
}).strict();
export type KeywordVideo = z.infer<typeof keywordVideo>;
export const keywordPoint = z.object({
  at: z.iso.datetime(),
  /** Null when none of your videos were among the results returned. */
  position: position.nullable(),
  results: whole.max(KEYWORD_RESULTS),
}).strict();
export type KeywordPoint = z.infer<typeof keywordPoint>;
export const keywordRecord = z.object({
  workspaceId: z.uuid(),
  id: z.uuid(),
  keyword: z.string().min(2).max(100),
  region: z.enum(REGIONS),
  addedAt: z.iso.datetime(),
  /** Included in scheduled checks. */
  tracked: z.boolean(),
  /** Oldest first. */
  points: z.array(keywordPoint).max(MAX_POINTS),
  snapshot: z.object({
    checkedAt: z.iso.datetime(),
    top: z.array(keywordVideo).max(KEYWORD_TOP),
    best: z.object({ position, id: keywordVideo.shape.id, title: keywordVideo.shape.title }).strict().nullable(),
  }).strict().nullable(),
}).strict();
export type KeywordRecord = z.infer<typeof keywordRecord>;
export interface KeywordList { keywords: KeywordRecord[]; searchesRemainingToday: number }

export const freshPoints = (points: readonly KeywordPoint[], now: number): KeywordPoint[] =>
  points.filter(point => now - Date.parse(point.at) <= KEYWORD_DAYS * DAY);
export const addPoint = (points: readonly KeywordPoint[], point: KeywordPoint): KeywordPoint[] =>
  [...freshPoints(points, Date.parse(point.at)), point].slice(-MAX_POINTS);

export interface RankMove { from: number | null; to: number | null; at: string; notable: boolean }
/** The newest rank against the check before it. Null when there is nothing to compare or no change. */
export function rankMove(points: readonly KeywordPoint[]): RankMove | null {
  const [before, after] = points.slice(-2);
  if (!before || !after || before.position === after.position) return null;
  const { position: from } = before, { position: to } = after;
  const top = (value: number | null) => value !== null && value <= KEYWORD_TOP;
  return { from, to, at: after.at,
    notable: from === null || to === null || Math.abs(from - to) >= RANK_MOVE || top(from) !== top(to) };
}
export const rankText = (value: number | null, results = KEYWORD_RESULTS) =>
  value === null ? `not in the ${results >= KEYWORD_RESULTS ? `first ${KEYWORD_RESULTS}` : `${results} ${results === 1 ? "result" : "results"}`}` : `#${value}`;

/** The words that carry meaning. A phrase made only of small words keeps all of them. */
export function keyWords(text: string): string[] {
  const all = words(text);
  const main = all.filter(useful);
  return [...new Set((main.length ? main : all).map(stem))];
}
export const mentions = (title: string, keyword: string): boolean => {
  const wanted = keyWords(keyword);
  const found = new Set(words(title).map(stem));
  return wanted.length > 0 && wanted.every(word => found.has(word));
};

export interface KeywordMeasures {
  videos: number;
  /** Middle value of lifetime views divided by age. Views come from everywhere, not only this search. */
  viewsPerDay: number | null;
  /** How many were published in the 12 months before the check. */
  recent: number;
  /** How many say every main word of the keyword in the title. */
  inTitle: number;
  subscribers: number | null;
  /** Of those with a public subscriber count, how many are on channels up to twice your size. */
  similarSize: { count: number; of: number } | null;
  own: number;
}
/** Plain counts from the first results. They are never added up into a score. */
export function keywordMeasures(
  { keyword, snapshot }: Pick<KeywordRecord, "keyword" | "snapshot">, subscribers: number | null,
): KeywordMeasures | null {
  if (!snapshot) return null;
  const { top, checkedAt } = snapshot;
  const age = (video: KeywordVideo) => (Date.parse(checkedAt) - Date.parse(video.publishedAt)) / DAY;
  const others = top.filter(video => !video.own);
  const sized = others.filter(video => video.subscribers !== null);
  return {
    videos: top.length,
    // A video under a day old has no daily figure yet.
    viewsPerDay: median(top.filter(video => video.views !== null && age(video) >= 1).map(video => video.views! / age(video))),
    recent: top.filter(video => age(video) <= 365).length,
    inTitle: top.filter(video => mentions(video.title, keyword)).length,
    subscribers: median(sized.map(video => video.subscribers!)),
    similarSize: subscribers === null || !sized.length ? null
      : { count: sized.filter(video => video.subscribers! <= subscribers * 2).length, of: sized.length },
    own: top.length - others.length,
  };
}

export const KEYWORD_SOURCES = ["search", "comments", "competitors"] as const;
export type KeywordSource = (typeof KEYWORD_SOURCES)[number];
export interface KeywordIdea {
  keyword: string;
  reasons: { source: KeywordSource; text: string }[];
  /** One of your titles that already contains every main word. */
  covered: string | null;
}
export interface KeywordIdeas {
  ideas: KeywordIdea[];
  /** The dates the search terms cover, or null when no channel audit is saved. */
  audit: { startDate: string; endDate: string } | null;
}
export const MAX_KEYWORD_IDEAS = 60;
export const MIN_PHRASE_VIDEOS = 3;
export const MIN_PHRASE_CHANNELS = 2;
const PER_SOURCE = 25;
export interface TitledVideo { title: string; channel: string; views: number | null }
/** Two and three word phrases that several videos on different channels share. */
export function titlePhrases(videos: readonly TitledVideo[]) {
  const found = new Map<string, { surface: string; channels: Set<string>; videos: Set<number>; views: number[] }>();
  videos.forEach(({ title, channel, views }, index) => {
    const list = words(title);
    for (let i = 0; i < list.length; i++) for (const length of [2, 3]) {
      const part = list.slice(i, i + length);
      if (part.length < length || !useful(part[0]!) || !useful(part.at(-1)!)) continue;
      const key = part.map(stem).join(" ");
      let phrase = found.get(key);
      if (!phrase) found.set(key, phrase = { surface: part.join(" "), channels: new Set(), videos: new Set(), views: [] });
      if (phrase.videos.has(index)) continue;
      phrase.videos.add(index);
      phrase.channels.add(channel);
      if (views !== null) phrase.views.push(views);
    }
  });
  const shared = [...found].filter(([, phrase]) =>
    phrase.videos.size >= MIN_PHRASE_VIDEOS && phrase.channels.size >= MIN_PHRASE_CHANNELS);
  // "Solar panel" adds nothing when the same videos all say "solar panel install".
  return shared.filter(([key, phrase]) => !shared.some(([longer, other]) =>
    longer !== key && ` ${longer} `.includes(` ${key} `) && other.videos.size >= phrase.videos.size))
    .map(([, phrase]) => ({
      phrase: phrase.surface, videos: phrase.videos.size, channels: phrase.channels.size, views: median(phrase.views),
    })).sort((a, b) => b.videos - a.videos || (b.views ?? 0) - (a.views ?? 0) || a.phrase.localeCompare(b.phrase));
}
/** Ideas from data already saved on this computer. Nothing here is an estimate of search volume. */
export function keywordIdeas({ terms, topics, videos, titles, channel, saved }: {
  terms: readonly (readonly [term: string, views: number, minutes: number])[];
  topics: readonly Pick<CommentTopic, "phrase" | "viewers">[];
  videos: readonly TitledVideo[]; titles: readonly string[]; channel: string; saved: readonly string[];
}): KeywordIdea[] {
  const joined = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const name = joined(channel);
  const skip = new Set(saved.map(normalizeKeyword));
  const ideas = new Map<string, KeywordIdea>();
  const add = (source: KeywordSource, raw: string, text: string) => {
    const keyword = normalizeKeyword(raw);
    const key = keyWords(keyword).sort().join(" ");
    // People searching for the channel by name already know it.
    if (!key || keyword.length < 2 || keyword.length > 100 || skip.has(keyword) ||
        (name.length >= 4 && joined(keyword).includes(name))) return;
    const idea = ideas.get(key);
    if (!idea) ideas.set(key, { keyword, reasons: [{ source, text }],
      covered: titles.find(title => mentions(title, keyword)) ?? null });
    else if (!idea.reasons.some(reason => reason.source === source)) idea.reasons.push({ source, text });
  };
  const count = (value: number, one: string) => `${Math.round(value).toLocaleString("en-US")} ${Math.round(value) === 1 ? one : `${one}s`}`;
  for (const [term, views] of [...terms].sort((a, b) => b[1] - a[1]).slice(0, PER_SOURCE))
    add("search", term, `${count(views, "view")} of your videos came from this search`);
  for (const topic of topics.slice(0, PER_SOURCE)) add("comments", topic.phrase, `${topic.viewers} viewers mention it in comments`);
  for (const phrase of titlePhrases(videos).slice(0, PER_SOURCE)) add("competitors", phrase.phrase,
    `In ${phrase.videos} titles on ${phrase.channels} watched channels${phrase.views === null ? "" : `, typically ${count(phrase.views, "view")}`}`);
  // Backed by more than one kind of evidence first. Otherwise each source keeps its own order.
  return [...ideas.values()].sort((a, b) => b.reasons.length - a.reasons.length).slice(0, MAX_KEYWORD_IDEAS);
}

export const KEYWORD_HOURS = [24, 72, 168] as const;
export const setKeywordChecksInput = z.object({ hours: z.literal(KEYWORD_HOURS).nullable() }).strict();
export type SetKeywordChecksInput = z.infer<typeof setKeywordChecksInput>;
export const keywordCheckSetting = z.object({ workspaceId: z.uuid(), hours: z.literal(KEYWORD_HOURS) }).strict();
export type KeywordCheckState = import("../main/youtube/scheduled-checks").CheckState<(typeof KEYWORD_HOURS)[number]>;
