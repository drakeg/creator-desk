import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, checkDatabase } from "../../src/main/storage/store";
import { Backups } from "../../src/main/storage/backups";
import { GoogleError } from "../../src/main/youtube/http";
import type { PublicReader } from "../../src/main/youtube/competitors";
import { Keywords } from "../../src/main/youtube/keywords";
import { KeywordChecks } from "../../src/main/youtube/keyword-checks";
import { reserveSearch, searchesLeft } from "../../src/main/youtube/search-allowance";
import { catchUp } from "../../src/shared/catch-up";
import {
  addPoint, keywordIdeas, keywordMeasures, keywordText, mentions, rankMove, rankText, titlePhrases, type KeywordPoint,
} from "../../src/shared/keywords";
import { SEARCHES_PER_DAY, SEARCH_RESERVE } from "../../src/shared/research";

const OWN = "UC1234567890123456789012";
const RIVAL = "UC9999999999999999999999";
const id = (n: number) => `video${String(n).padStart(6, "0")}`;
const stores: Store[] = [];
afterEach(() => { for (const store of stores.splice(0)) { store.close(); rmSync(store.root, { recursive: true, force: true }); } });
function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "keywords-")));
  stores.push(store);
  store.create({ name: "One" });
  const clock = { now: new Date("2027-01-01T12:00:00.000Z") };
  const calls: [string, Record<string, string>][] = [];
  /** Where my video appears among the results, or null. */
  const results = { mine: 14 as number | null, total: 50 };
  const reader: PublicReader = {
    ownChannelId: OWN, assertCurrent: () => {},
    get: async (resource, params) => {
      calls.push([resource, params]);
      const owner = (n: number) => n === results.mine ? OWN : n === 2 ? `UC${"h".repeat(22)}` : RIVAL;
      if (resource === "search") return { items: Array.from({ length: results.total }, (_, i) =>
        ({ id: { videoId: id(i + 1) }, snippet: { channelId: owner(i + 1), title: "Escaped &amp; title" } })) };
      if (resource === "videos") return { items: params.id!.split(",").map((video) => {
        const n = Number(video.slice(5));
        return { id: video, statistics: n === 3 ? {} : { viewCount: String(n * 1000) }, snippet: {
          title: n % 2 ? `RV solar panels ${n}` : `Camping ${n} & more`, channelId: owner(n), channelTitle: "A channel",
          publishedAt: n === 1 ? "2020-01-01T00:00:00Z" : "2026-12-22T12:00:00Z",
        } };
      }) };
      return { items: [{ id: RIVAL, statistics: { subscriberCount: "900" } }, { id: OWN, statistics: { subscriberCount: "500" } },
        { id: `UC${"h".repeat(22)}`, statistics: { hiddenSubscriberCount: true, subscriberCount: "0" } }] };
    },
  };
  return { store, clock, calls, results, reader, keywords: new Keywords(store, async () => reader, () => clock.now),
    later: (hours: number) => { clock.now = new Date(clock.now.getTime() + hours * 3_600_000); } };
}
const point = (position: number | null, at = "2027-01-01T00:00:00.000Z", results = 50): KeywordPoint => ({ at, position, results });

describe("keyword checks", () => {
  it("spends one search, records the best rank, and describes the first ten results", async () => {
    const { keywords, calls } = setup();
    const { keywords: [saved], searchesRemainingToday } = await keywords.check({ keyword: "  RV   Solar Panel ", region: "CA" });
    expect(calls.map(([resource]) => resource)).toEqual(["search", "videos", "channels"]);
    expect(calls[0]![1]).toMatchObject({ q: "rv solar panel", regionCode: "CA", maxResults: "50" });
    expect(searchesRemainingToday).toBe(SEARCHES_PER_DAY - 1);
    expect(saved).toMatchObject({ keyword: "rv solar panel", tracked: true, points: [{ position: 14, results: 50 }] });
    expect(saved!.snapshot!.best).toEqual({ position: 14, id: id(14), title: "Camping 14 & more" });
    expect(saved!.snapshot!.top).toHaveLength(10);
    expect(saved!.snapshot!.top[1]!.subscribers).toBeNull();
    expect(saved!.snapshot!.top[2]!.views).toBeNull();
    const measures = keywordMeasures(saved!, 450)!;
    expect(measures).toMatchObject({ videos: 10, recent: 9, inTitle: 5, subscribers: 900, similarSize: { count: 9, of: 9 }, own: 0 });
    expect(measures.viewsPerDay).toBeCloseTo(600);
    expect(keywordMeasures(saved!, null)!.similarSize).toBeNull();
  });
  it("adds to the same keyword, keeps countries apart, and never turns an absent rank into a number", async () => {
    const { keywords, results, later } = setup();
    await keywords.check({ keyword: "solar", region: "US" });
    later(24);
    Object.assign(results, { mine: null, total: 7 });
    await keywords.check({ keyword: "Solar", region: "US" });
    const { keywords: list } = await keywords.check({ keyword: "solar", region: "GB" });
    expect(list.map(record => [record.region, record.points.length])).toEqual([["GB", 1], ["US", 2]]);
    expect(list[1]!.points[1]).toMatchObject({ position: null, results: 7 });
    expect(list[1]!.snapshot!.best).toBeNull();
    expect(rankText(null, 7)).toBe("not in the 7 results");
  });
  it("handles no results, bad answers and removal without losing what was saved", async () => {
    const { keywords, results, reader, store } = setup();
    Object.assign(results, { mine: null, total: 0 });
    const { keywords: [empty] } = await keywords.check({ keyword: "zzz", region: "US" });
    expect(keywordMeasures(empty!, 10)).toMatchObject({ videos: 0, viewsPerDay: null, subscribers: null });
    reader.get = async () => ({ items: [{ id: "nope" }] });
    await expect(keywords.recheck({ id: empty!.id })).rejects.toThrow(/invalid search results/);
    expect(keywords.list()).toMatchObject({ keywords: [empty], searchesRemainingToday: SEARCHES_PER_DAY - 2 });
    expect(keywords.track({ id: empty!.id, tracked: false }).keywords[0]!.tracked).toBe(false);
    expect(keywords.remove({ id: empty!.id }).keywords).toEqual([]);
    store.create({ name: "Two" });
    await expect(keywords.recheck({ id: empty!.id })).rejects.toThrow(/not saved/);
  });
  it("shares one daily allowance with topic research and resets it at midnight UTC", async () => {
    const { keywords, store, clock, calls, later } = setup();
    const workspace = store.state().selectedWorkspaceId!;
    for (let i = 0; i < SEARCHES_PER_DAY; i++) reserveSearch(store, workspace, clock.now);
    expect(searchesLeft(store, workspace, clock.now)).toBe(0);
    await expect(keywords.check({ keyword: "solar", region: "US" })).rejects.toThrow(/limit of 40 searches/);
    expect(calls).toEqual([]);
    later(12);
    expect(keywords.list().searchesRemainingToday).toBe(SEARCHES_PER_DAY);
  });
  it("clears results after 30 days and validates backups", async () => {
    const { keywords, store, later } = setup();
    await keywords.check({ keyword: "solar", region: "US" });
    const path = join(store.root, "keywords.creatorbackup");
    const backups = new Backups(store);
    await backups.export(path);
    later(31 * 24);
    expect(keywords.list().keywords[0]).toMatchObject({ keyword: "solar", points: [], snapshot: null });
    await backups.restore(backups.inspect(path).previewId);
    expect(checkDatabase(store.db)).toHaveLength(1);
    store.db.exec(`UPDATE settings SET value=replace(value,'"region":"US"','"region":"XX"') WHERE key LIKE 'keyword:%'`);
    expect(() => checkDatabase(store.db)).toThrow(/keyword is invalid/);
  });
});
describe("scheduled rank checks", () => {
  it("checks only tracked keywords after opting in, and tells the creator about large moves", async () => {
    const { keywords, store, clock, calls, results, reader, later } = setup();
    await keywords.check({ keyword: "solar", region: "US" });
    const second = (await keywords.check({ keyword: "towing", region: "US" })).keywords[1]!;
    keywords.track({ id: second.id, tracked: false });
    const told: unknown[] = [];
    const checks = new KeywordChecks(store, { state: () => ({ connected: true }) as never }, () => keywords,
      operation => operation(), (record, move) => told.push([record.keyword, move.from, move.to]), () => clock.now.getTime());
    later(25);
    calls.length = 0;
    await checks.tick();
    expect(calls).toEqual([]);
    checks.set({ hours: 24 });
    results.mine = 12;
    await checks.tick();
    await checks.tick();
    expect(calls.filter(([resource]) => resource === "search").map(([, params]) => params.q)).toEqual(["solar"]);
    expect(told).toEqual([]);
    later(24);
    results.mine = 8;
    await checks.tick();
    expect(told).toEqual([["solar", 12, 8]]);
    later(24);
    reader.get = async () => { throw new GoogleError(401, "authError"); };
    await checks.tick();
    expect(checks.state()).toMatchObject({ paused: true, nextAt: null, hours: 24 });
    expect(checkDatabase(store.db)).toHaveLength(1);
    expect(checks.set({ hours: null })).toMatchObject({ hours: null, paused: false });
  });
  it("leaves searches for the creator", async () => {
    const { keywords, store, clock, later, calls } = setup();
    await keywords.check({ keyword: "solar", region: "US" });
    const checks = new KeywordChecks(store, { state: () => ({ connected: true }) as never }, () => keywords,
      operation => operation(), undefined, () => clock.now.getTime());
    checks.set({ hours: 24 });
    later(30);
    for (let i = 0; i < SEARCHES_PER_DAY - SEARCH_RESERVE; i++) reserveSearch(store, store.state().selectedWorkspaceId!, clock.now);
    calls.length = 0;
    await checks.tick();
    expect(calls).toEqual([]);
    expect(checks.state().nextAt).toBeNull();
  });
});
describe("ranks and ideas", () => {
  it("flags only moves worth mentioning", () => {
    expect(rankMove([point(5)])).toBeNull();
    expect(rankMove([point(null), point(null)])).toBeNull();
    expect(rankMove([point(20), point(18)])).toMatchObject({ notable: false });
    expect(rankMove([point(11), point(10)])).toMatchObject({ notable: true });
    expect(rankMove([point(30), point(25)])).toMatchObject({ notable: true });
    expect(rankMove([point(9), point(null)])).toMatchObject({ from: 9, to: null, notable: true });
    expect(addPoint([point(1, "2026-11-01T00:00:00.000Z"), point(2)], point(3, "2027-01-02T00:00:00.000Z")).map(item => item.position)).toEqual([2, 3]);
  });
  it("shows large moves once on the catch-up card", () => {
    const record = { id: "k", keyword: "solar", points: [point(20), point(4, "2027-01-01T10:00:00.000Z")] } as never;
    const card = (at: string) => catchUp({ now: "2027-01-01T12:00:00.000Z", seen: { at, commentsThrough: at }, inbox: null,
      events: [], channels: new Map(), proposals: [], videoTitles: new Map(), keywords: [record] }).ranks;
    expect(card("2027-01-01T09:00:00.000Z")).toEqual({ total: 1, examples: [{ id: "k", text: "solar: #4", detail: "was #20" }] });
    expect(card("2027-01-01T11:00:00.000Z").total).toBe(0);
  });
  it("matches whole words and simple plurals, ignoring small words", () => {
    expect(mentions("Installing Solar Panels on our RV", "solar panel for the rv")).toBe(true);
    expect(mentions("Solarium tour", "solar")).toBe(false);
    expect(keywordText.safeParse(" x ").success).toBe(false);
  });
  it("finds phrases shared by several channels and drops the shorter copy", () => {
    const video = (title: string, channel: string, views = 100) => ({ title, channel, views });
    const phrases = titlePhrases([
      video("Fifth wheel hitch install", "A"), video("My fifth wheel hitch", "B", 300), video("Fifth Wheel Hitch fix", "B", 200),
      video("Diesel heater", "A"), video("Diesel heater", "A"), video("Diesel heater", "A"),
    ]);
    expect(phrases).toEqual([{ phrase: "fifth wheel hitch", videos: 3, channels: 2, views: 200 }]);
  });
  it("combines evidence, skips the channel's own name and saved keywords, and names covering titles", () => {
    const ideas = keywordIdeas({
      terms: [["mad mallards adventures", 90, 1], ["rv solar", 40, 1], ["battery bank", 1, 1], ["tow mirrors", 30, 1]],
      topics: [{ phrase: "battery banks", viewers: 4 }], videos: [], titles: ["RV Solar for beginners"],
      channel: "Mad Mallard's Adventures".replace("'s", "s"), saved: ["Tow mirrors"],
    });
    expect(ideas.map(idea => [idea.keyword, idea.reasons.map(reason => reason.source), idea.covered])).toEqual([
      ["battery bank", ["search", "comments"], null], ["rv solar", ["search"], "RV Solar for beginners"],
    ]);
    expect(ideas[0]!.reasons[0]!.text).toBe("1 view of your videos came from this search");
  });
});
