import { z } from "zod";
import { optimizationResult } from "./optimization";
import { cue, type Cue } from "./shorts";

/** YouTube shows chapters only when a list meets all of these. */
export const MIN_CHAPTERS = 3;
export const MIN_CHAPTER_SECONDS = 10;
export const MAX_CHAPTERS = 30;
export interface Chapter { start: number; title: string }
export interface ChapterSuggestion extends Chapter {
  /** The first words spoken there, so a title can be written without playing the video. */
  spoken: string;
  check: string[];
}
export const suggestChaptersInput = z.object({
  videoId: optimizationResult.shape.videoId,
  title: optimizationResult.shape.title,
  cues: z.array(cue).min(1, "Choose an SRT or VTT transcript first.").max(10_000),
}).strict();
export type SuggestChaptersInput = z.infer<typeof suggestChaptersInput>;

export function chapterTime(seconds: number): string {
  const whole = Math.floor(seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  return hours ? `${hours}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`
    : `${Math.floor(whole / 60)}:${two(whole % 60)}`;
}
export function parseChapterTime(text: string): number | null {
  const match = /^\s*(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\s*$/.exec(text);
  if (!match || (match[1] && Number(match[2]) > 59)) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
export const cuesLength = (cues: readonly Cue[]) => cues.reduce((end, item) => Math.max(end, item.end), 0);
/** What is said from this moment, cut at a word. */
export function spokenAt(cues: readonly Cue[], start: number, limit = 120): string {
  let text = "";
  for (const item of cues) {
    if (item.end <= start) continue;
    text = `${text} ${item.text}`.replace(/\s+/g, " ").trim();
    if (text.length > limit) return `${text.slice(0, limit).replace(/\s\S*$/, "")}…`;
  }
  return text;
}
/** Chapters start where someone starts speaking, never at a made-up time. */
export function nearestCue(cues: readonly Cue[], seconds: number): number {
  return cues.reduce((best, item) =>
    Math.abs(item.start - seconds) < Math.abs(best - seconds) ? item.start : best, cues[0]?.start ?? 0);
}

/** Likely section breaks without AI: the longest pauses, kept well apart. Titles are left to the creator. */
export function chapterBreaks(cues: readonly Cue[]): ChapterSuggestion[] {
  const length = cuesLength(cues);
  if (length < MIN_CHAPTERS * MIN_CHAPTER_SECONDS) return [];
  const count = Math.max(MIN_CHAPTERS, Math.min(12, Math.round(length / 150)));
  const spacing = Math.max(MIN_CHAPTER_SECONDS, length / (count * 2));
  const picked = [0];
  const fits = (start: number) => length - start >= MIN_CHAPTER_SECONDS &&
    picked.every(other => Math.abs(other - start) >= spacing);
  let spoken = 0;
  const pauses = cues.map(item => {
    const pause = item.start - spoken;
    spoken = Math.max(spoken, item.end);
    return { start: item.start, pause };
  }).filter(item => item.pause >= 0.7).sort((a, b) => b.pause - a.pause || a.start - b.start);
  for (const { start } of pauses) if (picked.length < count && fits(start)) picked.push(start);
  // Automatic captions often have no pauses. Fall back to even steps at real cue starts.
  for (let i = 1; i < count && picked.length < count; i++) {
    const start = nearestCue(cues, i * length / count);
    if (fits(start)) picked.push(start);
  }
  return picked.sort((a, b) => a - b)
    .map(start => ({ start, title: "", spoken: spokenAt(cues, start), check: [] }));
}

/** Transcript passages small enough to send, each one starting at a real cue. */
export function transcriptBlocks(cues: readonly Cue[], budget: number): { id: number; start: number; text: string }[] {
  if (!cues.length) return [];
  const length = cuesLength(cues);
  // Enough words per passage to recognise a subject, and no more passages than the budget allows.
  const count = Math.max(MIN_CHAPTERS, Math.min(120, Math.floor(budget / 110), Math.ceil(length / 15)));
  const size = length / count;
  const blocks: { start: number; text: string }[] = [];
  for (const item of cues) {
    const current = blocks.at(-1);
    if (!current || item.start >= current.start + size) blocks.push({ start: item.start, text: item.text });
    else current.text += ` ${item.text}`;
  }
  const share = Math.max(40, Math.floor(budget / blocks.length) - 40);
  return blocks.map(({ start, text }, id) => ({
    id, start, text: text.length > share ? text.slice(0, share).replace(/\s\S*$/, "") : text,
  }));
}

/** Problems that would stop YouTube from showing these chapters. */
export function chapterProblems(chapters: readonly Chapter[], length: number): string[] {
  const problems: string[] = [];
  if (chapters.length < MIN_CHAPTERS) problems.push(`Use at least ${MIN_CHAPTERS} chapters.`);
  if (chapters.length && Math.floor(chapters[0]!.start) !== 0) problems.push("The first chapter must start at 0:00.");
  if (chapters.some(chapter => !chapter.title.trim())) problems.push("Give every chapter a title.");
  if (chapters.some(chapter => /[<>\n]/.test(chapter.title))) problems.push("Chapter titles cannot contain < or >.");
  const ends = [...chapters.slice(1).map(chapter => Math.floor(chapter.start)), Math.floor(length)];
  if (chapters.some((chapter, i) => ends[i]! - Math.floor(chapter.start) < MIN_CHAPTER_SECONDS))
    problems.push(`Each chapter must last at least ${MIN_CHAPTER_SECONDS} seconds.`);
  return problems;
}
export const chapterList = (chapters: readonly Chapter[]) =>
  chapters.map(({ start, title }) => `${chapterTime(start)} ${title.replace(/\s+/g, " ").trim()}`).join("\n");

const CHAPTER_LINE = /^\s*[([]?(?:\d{1,2}:)?\d{1,3}:[0-5]\d[)\]]?(?=\s|$)/;
/** Replaces an existing chapter list in a description, or adds one below. Nothing else changes. */
export function putChapters(description: string, chapters: readonly Chapter[]): { text: string; replaced: number } {
  const lines = description.split("\n");
  let start = -1, end = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!CHAPTER_LINE.test(lines[i]!)) continue;
    let last = i;
    while (last + 1 < lines.length && CHAPTER_LINE.test(lines[last + 1]!)) last++;
    if (last - i + 1 >= MIN_CHAPTERS) { start = i; end = last; break; }
    i = last;
  }
  const list = chapterList(chapters);
  if (start >= 0) {
    lines.splice(start, end - start + 1, ...list.split("\n"));
    return { text: lines.join("\n"), replaced: end - start + 1 };
  }
  return { text: description.trim() ? `${description.replace(/\s+$/, "")}\n\n${list}` : list, replaced: 0 };
}
