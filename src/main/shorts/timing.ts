import { validCutLength, type Clip, type Cue } from "../../shared/shorts";

/** start, end, text. Kept apart from cues, which the creator can edit. */
export type WordTime = [start: number, end: number, text: string];
export const MAX_WORDS = 60000;
type Range = { start: number; end: number };

const fold = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Shares a caption's time between its words by length, for captions without word times. */
function estimate({ start, end, text }: Cue): WordTime[] {
  const parts = text.split(/\s+/).filter(Boolean);
  const weight = (part: string) => part.length + 1;
  const total = parts.reduce((sum, part) => sum + weight(part), 0);
  let at = start;
  return parts.map((part, i) => {
    const from = at;
    at = i === parts.length - 1 ? end : at + (end - start) * weight(part) / total;
    return [from, at, part];
  });
}
/** Measured times are used only while they still match the caption, so an edited caption is re-timed.
 * `measured` must be in time order. */
export function wordsForCues(cues: Cue[], measured: WordTime[]): { words: WordTime[]; estimated: number } {
  const words: WordTime[] = [];
  let estimated = 0;
  let next = 0;
  for (const item of cues) {
    while (next < measured.length && (measured[next]![0] + measured[next]![1]) / 2 < item.start) next++;
    const inside: WordTime[] = [];
    for (let i = next; i < measured.length && (measured[i]![0] + measured[i]![1]) / 2 <= item.end; i++)
      inside.push(measured[i]!);
    const spoken = item.text.split(/\s+/).filter(Boolean);
    if (inside.length && fold(inside.map(word => word[2]).join("")) === fold(item.text)) {
      // Providers often return bare words, so punctuation is taken from the caption where it lines up.
      words.push(...inside.map(([start, end, text], i): WordTime =>
        [start, end, inside.length === spoken.length ? spoken[i]! : text]));
    } else {
      words.push(...estimate(item));
      estimated++;
    }
  }
  return { words: words.sort((a, b) => a[0] - b[0]), estimated };
}

const PAUSE = 0.8;
const ABBREVIATION = /^(?:mr|mrs|ms|dr|st|vs|etc|no|approx|e\.g|i\.e|[a-z])\.$/i;
/** Where sentences start and end: at closing punctuation, or a clear pause when there is none. */
export function sentences(words: WordTime[]): Range[] {
  const found: Range[] = [];
  let start: number | null = null;
  words.forEach(([from, to, text], i) => {
    start ??= from;
    const following = words[i + 1];
    const closed = /[.!?…]["'”’)\]]*$/.test(text) && !ABBREVIATION.test(text);
    if (!following || closed || following[0] - to >= PAUSE) {
      found.push({ start, end: Math.max(to, start) });
      start = null;
    }
  });
  return found;
}
const REACH = 12;
/** Moves each edge to the nearest sentence, never further than a few seconds, and adds a little room
 * in the silence around it. An edge with no sentence near it stays where it was. */
export function snapToSentences(range: Range, words: WordTime[], duration: number): Range {
  const all = sentences(words);
  const nearest = (time: number, edge: "start" | "end") => {
    // A cut inside a sentence grows to include all of it before it considers dropping words.
    const holding = all.find(item => item.start <= time + 0.05 && item.end >= time - 0.05 &&
      (edge === "start" ? item.end > time + 0.05 : item.start < time - 0.05));
    if (holding && Math.abs(holding[edge] - time) <= REACH) return holding[edge];
    const near = all.map(item => item[edge]).sort((a, b) => Math.abs(a - time) - Math.abs(b - time))[0];
    return near !== undefined && Math.abs(near - time) <= REACH ? near : null;
  };
  const roomBefore = (time: number) => {
    const before = words.filter(word => word[0] < time - 0.01).reduce((last, word) => Math.max(last, word[1]), 0);
    return Math.max(0, time - Math.min(0.15, Math.max(0, time - before) / 2));
  };
  const roomAfter = (time: number) => {
    const after = words.find(word => word[0] >= time - 0.01)?.[0] ?? duration;
    return Math.min(duration, time + Math.min(0.3, Math.max(0, after - time) / 2));
  };
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const start = nearest(range.start, "start");
  const end = nearest(range.end, "end");
  const from = start === null ? range.start : round(roomBefore(start));
  const to = end === null ? range.end : Math.min(duration, round(roomAfter(end)));
  // One clean edge is better than none when both together would make the clip too long or too short.
  return [{ start: from, end: to }, { start: from, end: range.end }, { start: range.start, end: to }]
    .find(validCutLength) ?? { start: range.start, end: range.end };
}
/** Keeps the earlier, higher-ranked clip whenever two share more than a moment of video. */
export function withoutOverlaps<T extends Range>(ranked: T[]): T[] {
  return ranked.reduce<T[]>((kept, item) =>
    kept.some(other => Math.min(other.end, item.end) - Math.max(other.start, item.start) > 0.5)
      ? kept : [...kept, item], []);
}

const FRAME = 30;
const KEEP_AROUND = 0.15;
const MIN_KEPT = 0.2;
export const MIN_PAUSE = 0.6;
/** Reads FFmpeg's silencedetect messages. Times are relative to the start of the clip. */
export function parseSilences(output: string, length: number): Range[] {
  const found: Range[] = [];
  let start: number | null = null;
  for (const [, kind, value] of output.matchAll(/silence_(start|end):\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?)/g)) {
    const time = Math.min(length, Math.max(0, Number(value)));
    if (kind === "start") start = time;
    else if (start !== null) { found.push({ start, end: time }); start = null; }
  }
  if (start !== null) found.push({ start, end: length });
  return found.filter(item => item.end > item.start);
}
/** The parts of a clip to keep, on whole frames so picture and sound stay together. */
export function keptParts(silences: Range[], length: number): Range[] {
  const frame = (value: number) => Math.round(value * FRAME) / FRAME;
  const last = Math.floor(length * FRAME) / FRAME;
  const parts: Range[] = [];
  let at = 0;
  for (const silence of silences) {
    // The very start and end of a clip need no breathing room before or after them.
    const from = frame(silence.start <= 0.05 ? 0 : silence.start + KEEP_AROUND);
    const to = frame(silence.end >= length - 0.05 ? last : silence.end - KEEP_AROUND);
    if (silence.end - silence.start < MIN_PAUSE || to - from < MIN_KEPT) continue;
    if (from - at >= MIN_KEPT) parts.push({ start: at, end: from });
    at = to;
  }
  if (last - at >= MIN_KEPT) parts.push({ start: at, end: last });
  return parts;
}
/** Where a moment of the clip lands once the parts between are gone. */
export function shiftTime(time: number, parts: Range[]): number {
  return parts.reduce((sum, part) => sum + Math.max(0, Math.min(time, part.end) - part.start), 0);
}
/** Clip-relative captions, moved to match any removed pauses. */
export function clipCues(cues: Cue[], clip: Pick<Clip, "start" | "end">, parts: Range[] | null): Cue[] {
  const move = (time: number) => parts ? shiftTime(time, parts) : time;
  return cues.filter(item => item.end > clip.start && item.start < clip.end).map(item => ({
    ...item, start: move(Math.max(0, item.start - clip.start)), end: move(Math.min(clip.end, item.end) - clip.start),
  })).filter(item => item.end > item.start);
}

const WORDS_SHOWN = 4;
const LETTERS_SHOWN = 20;
/** Styled captions showing a few words at a time, with the one being said in colour.
 * Takes words that are already relative to the finished clip. */
export function wordCaptions(words: WordTime[]): string {
  const clean = words.map(([start, end, text]): WordTime => [start, end, text.replace(/[{}\\\r\n]/g, "").trim()])
    .filter(([start, end, text]) => text && end > start);
  const groups: WordTime[][] = [];
  for (const word of clean) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const letters = group?.reduce((sum, item) => sum + item[2].length + 1, 0) ?? 0;
    if (group && previous && group.length < WORDS_SHOWN && letters + word[2].length <= LETTERS_SHOWN &&
        word[0] - previous[1] < PAUSE && !/[.!?…]["'”’)\]]*$/.test(previous[2])) group.push(word);
    else groups.push([word]);
  }
  const stamp = (seconds: number) => {
    const units = Math.round(seconds * 100);
    const two = (value: number) => String(value).padStart(2, "0");
    return `${Math.floor(units / 360000)}:${two(Math.floor(units / 6000) % 60)}:${two(Math.floor(units / 100) % 60)}.${two(units % 100)}`;
  };
  const lines = groups.flatMap((group, at) => group.flatMap(([start, end], i) => {
    const next = group[i + 1]?.[0] ?? Math.min(end + 0.25, groups[at + 1]?.[0]?.[0] ?? Infinity);
    if (stamp(next) <= stamp(start)) return [];
    const text = group.map((word, k) => k === i ? `{\\c&H00D7FF&}${word[2]}{\\r}` : word[2]).join(" ");
    return [`Dialogue: 0,${stamp(start)},${stamp(next)},Words,,0,0,0,,${text}`];
  }));
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Words,Arial,68,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,1,2,50,50,330,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join("\n")}
`;
}
