import { describe, expect, it } from "vitest";
import {
  chapterBreaks, chapterList, chapterProblems, chapterTime, nearestCue, parseChapterTime, putChapters, transcriptBlocks,
} from "../../src/shared/chapters";
import type { Cue } from "../../src/shared/shorts";

const talk = (count: number, pauses: Record<number, number> = {}): Cue[] => {
  let at = 0;
  return Array.from({ length: count }, (_, i) => {
    at += pauses[i] ?? 0;
    const start = at;
    at += 5;
    return { start, end: at, text: `Line ${i} of the tour` };
  });
};
const three = [{ start: 0, title: "Intro" }, { start: 60, title: "Hitch" }, { start: 125.6, title: "Brakes" }];

describe("chapters", () => {
  it("writes and reads YouTube times", () => {
    expect([0, 65.9, 600, 3725].map(chapterTime)).toEqual(["0:00", "1:05", "10:00", "1:02:05"]);
    expect(["0:00", "1:05", "90:00", "1:02:05"].map(parseChapterTime)).toEqual([0, 65, 5400, 3725]);
    for (const bad of ["", "65", "1:75", "1:75:00", "a:bc"]) expect(parseChapterTime(bad), bad).toBeNull();
  });
  it("breaks at the longest pauses, and only at real cue starts", () => {
    const cues = talk(60, { 20: 4, 21: 3, 40: 6 });
    const starts = chapterBreaks(cues).map(item => item.start);
    expect(starts[0]).toBe(0);
    expect(starts).toContain(cues[20]!.start);
    expect(starts).toContain(cues[40]!.start);
    // The pause right after another chapter is too close to be its own.
    expect(starts).not.toContain(cues[21]!.start);
    expect(starts.slice(1).every(start => cues.some(item => item.start === start))).toBe(true);
    expect(chapterBreaks(cues).every(item => item.title === "" && item.spoken)).toBe(true);
  });
  it("still works when captions have no pauses, and refuses very short videos", () => {
    const starts = chapterBreaks(talk(120)).map(item => item.start);
    expect(starts.length).toBeGreaterThanOrEqual(3);
    expect(chapterBreaks(talk(4))).toEqual([]);
    expect(nearestCue(talk(10), 12)).toBe(10);
  });
  it("sends whole passages within the budget", () => {
    const cues = talk(2000);
    const blocks = transcriptBlocks(cues, 8000);
    expect(blocks.reduce((total, item) => total + item.text.length, 0)).toBeLessThanOrEqual(8000);
    expect(blocks.every(item => cues.some(other => other.start === item.start))).toBe(true);
    expect(blocks.at(-1)!.start).toBeGreaterThan(9000);
  });
  it("lists every reason YouTube would ignore the chapters", () => {
    expect(chapterProblems(three, 200)).toEqual([]);
    expect(chapterProblems(three.slice(0, 2), 200)).toHaveLength(1);
    expect(chapterProblems([{ start: 3, title: "" }, three[1]!, three[2]!], 130)).toHaveLength(3);
  });
  it("replaces only an existing list and keeps everything else", () => {
    expect(chapterList(three)).toBe("0:00 Intro\n1:00 Hitch\n2:05 Brakes");
    const before = "Our tour.\n\n0:00 Old\n0:30 Older\n(1:00) Oldest\n\nGear: https://example.com";
    expect(putChapters(before, three)).toEqual({
      text: `Our tour.\n\n${chapterList(three)}\n\nGear: https://example.com`, replaced: 3,
    });
    // One time mentioned in a sentence is not a chapter list.
    expect(putChapters("Meet us at\n9:30 sharp", three)).toEqual({
      text: `Meet us at\n9:30 sharp\n\n${chapterList(three)}`, replaced: 0,
    });
    expect(putChapters("", three).text).toBe(chapterList(three));
  });
});
