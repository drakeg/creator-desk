import { expect, it } from "vitest";
import {
  clipCues, keptParts, parseSilences, sentences, shiftTime, snapToSentences, withoutOverlaps, wordCaptions, wordsForCues,
  type WordTime,
} from "../../src/main/shorts/timing";
import { cutFilters } from "../../src/main/shorts/ffmpeg";
import { clip } from "../../src/shared/shorts";

const words = (text: string, start = 0, each = 0.5): WordTime[] =>
  text.split(" ").map((word, i) => [start + i * each, start + i * each + each, word]);

it("uses measured word times, keeps caption punctuation, and re-times an edited caption", () => {
  const cues = [{ start: 0, end: 2, text: "Hello there, friends." }, { start: 2, end: 4, text: "Fixed wording here" }];
  const measured: WordTime[] = [[0.1, 0.4, "Hello"], [0.5, 0.9, "there"], [1, 1.8, "friends"], [2.1, 2.5, "Wrong"], [2.6, 3.9, "wording"]];
  const result = wordsForCues(cues, measured);
  expect(result.estimated).toBe(1);
  expect(result.words.slice(0, 3)).toEqual([[0.1, 0.4, "Hello"], [0.5, 0.9, "there,"], [1, 1.8, "friends."]]);
  expect(result.words.slice(3).map(word => word[2])).toEqual(["Fixed", "wording", "here"]);
  expect(result.words[3]![0]).toBe(2);
  expect(result.words.at(-1)![1]).toBe(4);
});
it("finds sentences by punctuation, or by pauses when there is none", () => {
  expect(sentences(words("We drove all day. Then it rained."))).toEqual([{ start: 0, end: 2 }, { start: 2, end: 3.5 }]);
  expect(sentences(words("Dr. Smith has a 5.9 Cummins."))).toHaveLength(1);
  expect(sentences([...words("no marks here"), ...words("after a pause", 4)])).toEqual([{ start: 0, end: 1.5 }, { start: 4, end: 5.5 }]);
});
it("moves edges to whole sentences without going far, past the video, or over the limit", () => {
  const said = [...words("First sentence here. Second one ends now.", 1), ...words("Third one.", 10)];
  // Starts and ends mid-sentence, so both sentences are completed, with a little room in the silence.
  expect(snapToSentences({ start: 1.6, end: 3 }, said, 12)).toEqual({ start: 0.85, end: 4.8 });
  // Back-to-back sentences leave no room, so no other words are let in.
  expect(snapToSentences({ start: 2.5, end: 4.5 }, said, 12)).toEqual({ start: 2.5, end: 4.8 });
  expect(snapToSentences({ start: 10, end: 11 }, said, 11).end).toBe(11);
  const far = { start: 40, end: 50 };
  expect(snapToSentences(far, said, 60)).toEqual(far);
  const endless = words(Array(400).fill("word").join(" "));
  expect(snapToSentences({ start: 60, end: 90 }, endless, 200)).toEqual({ start: 60, end: 90 });
  const long = snapToSentences({ start: 5, end: 180 }, [...words("Begins early here and goes on.", 1), ...words("Ends late now.", 179.5)], 200);
  expect(long.end - long.start).toBeLessThanOrEqual(180);
});
it("drops a lower-ranked clip that shares video with a better one", () => {
  expect(withoutOverlaps([{ start: 10, end: 30 }, { start: 25, end: 50 }, { start: 29.8, end: 45 }, { start: 60, end: 70 }]))
    .toEqual([{ start: 10, end: 30 }, { start: 29.8, end: 45 }, { start: 60, end: 70 }]);
});
it("keeps breathing room around pauses, on whole frames", () => {
  const silences = parseSilences("silence_start: -0.01\nx silence_end: 1 | d\nsilence_start: 4\nsilence_end: 6\nsilence_start: 9", 10);
  expect(silences).toEqual([{ start: 0, end: 1 }, { start: 4, end: 6 }, { start: 9, end: 10 }]);
  const parts = keptParts(silences, 10);
  expect(parts).toHaveLength(2);
  expect(parts[0]!.start).toBeCloseTo(0.85, 1);
  expect(parts[1]!.end).toBeCloseTo(9.15, 1);
  for (const { start, end } of parts) for (const time of [start, end]) expect(time * 30).toBeCloseTo(Math.round(time * 30), 6);
  expect(keptParts([], 5)).toEqual([{ start: 0, end: 5 }]);
  expect(keptParts([{ start: 0, end: 5 }], 5)).toEqual([]);
  expect(parseSilences("nothing", 5)).toEqual([]);
});
it("moves captions with the cuts and drops ones that fall inside them", () => {
  const parts = [{ start: 0, end: 2 }, { start: 5, end: 8 }];
  expect(shiftTime(6, parts)).toBe(3);
  expect(shiftTime(3, parts)).toBe(2);
  expect(clipCues([
    { start: 11, end: 12, text: "a" }, { start: 12.5, end: 14, text: "gone" }, { start: 14, end: 16, text: "b" },
  ], { start: 10, end: 18 }, parts)).toEqual([{ start: 1, end: 2, text: "a" }, { start: 2, end: 3, text: "b" }]);
  const graph = cutFilters(clip.parse({ start: 0, end: 8, title: "x", fit: "blur", captions: true, captionStyle: "words" }), parts);
  expect(graph).toContain("concat=n=2:v=1:a=1");
  expect(graph).toMatch(/subtitles=captions\.ass\[picture\]$/);
});
it("shows a few words at a time, highlights one, and cannot be given styling by a caption", () => {
  const text = wordCaptions(words("This is {\\b1}fine today. Next one"));
  const lines = text.split("\n").filter(line => line.startsWith("Dialogue"));
  expect(lines).toHaveLength(6);
  expect(lines[0]).toBe("Dialogue: 0,0:00:00.00,0:00:00.50,Words,,0,0,0,,{\\c&H00D7FF&}This{\\r} is b1fine");
  expect(lines[4]).toContain("}Next{\\r} one");
  expect(text).not.toContain("{\\b1}");
});
