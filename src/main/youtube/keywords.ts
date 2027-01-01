import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import {
  addPoint, checkKeywordInput, freshPoints, keywordCheckSetting, keywordIdInput, keywordRecord, trackKeywordInput,
  KEYWORD_RESULTS, KEYWORD_TOP, MAX_KEYWORDS, type KeywordList, type KeywordRecord,
} from "../../shared/keywords";
import { researchVideo } from "../../shared/research";
import type { Store } from "../storage/store";
import type { PublicReader } from "./competitors";
import { reserveSearch, searchesLeft } from "./search-allowance";

const PREFIX = "keyword:";
export const KEYWORD_CHECKS = "keyword-checks:";
const MAX_CHARACTERS = 9500;
const keyOf = (workspaceId: string, id: string) => `${PREFIX}${workspaceId}:${id}`;
const invalid = () => new CoreError("INVALID_BACKUP", "A saved keyword is invalid.");
function readRows<T>(db: DatabaseSync, prefix: string, schema: z.ZodType<T>, keyFor: (value: T) => string): T[] {
  return db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=? ORDER BY key")
    .all(prefix.length, prefix).map((row) => {
      let decoded: unknown;
      try { decoded = JSON.parse(String(row.value)); } catch { throw invalid(); }
      const parsed = schema.safeParse(decoded);
      if (!parsed.success || row.key !== keyFor(parsed.data)) throw invalid();
      return parsed.data;
    });
}
const readKeywords = (db: DatabaseSync, workspaceId?: string): KeywordRecord[] =>
  readRows(db, workspaceId ? `${PREFIX}${workspaceId}:` : PREFIX, keywordRecord, (value) => keyOf(value.workspaceId, value.id));
export function validateKeywords(db: DatabaseSync, workspaces: { id: string }[]) {
  const counts = new Map(workspaces.map((workspace) => [workspace.id, 0]));
  for (const { workspaceId } of readKeywords(db)) {
    const count = counts.get(workspaceId);
    if (count === undefined || count >= MAX_KEYWORDS) throw invalid();
    counts.set(workspaceId, count + 1);
  }
  for (const { workspaceId } of readRows(db, KEYWORD_CHECKS, keywordCheckSetting, (value) => KEYWORD_CHECKS + value.workspaceId))
    if (!counts.has(workspaceId)) throw invalid();
}

const count = z.string().regex(/^\d+$/).transform(Number)
  .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
const searchPage = z.object({
  items: z.array(z.object({
    id: z.object({ videoId: researchVideo.shape.id }),
    snippet: z.object({ channelId: z.string() }),
  })).max(KEYWORD_RESULTS).default([]),
});
const videoPage = z.object({
  items: z.array(z.object({
    id: z.string(),
    snippet: z.object({
      title: z.string().min(1).max(200), channelId: z.string(), channelTitle: z.string().min(1).max(250),
      publishedAt: z.iso.datetime({ offset: true }),
    }),
    statistics: z.object({ viewCount: count.optional() }).optional(),
  })).max(KEYWORD_RESULTS).default([]),
});
const channelPage = z.object({
  items: z.array(z.object({
    id: z.string(),
    statistics: z.object({ subscriberCount: count.optional(), hiddenSubscriberCount: z.boolean().optional() }).optional(),
  })).max(KEYWORD_RESULTS).default([]),
});

/** Saved keywords, where the channel ranks for them, and what ranks there now. */
export class Keywords {
  constructor(
    private readonly store: Store,
    private readonly reader: () => Promise<PublicReader>,
    private readonly now: () => Date = () => new Date(),
  ) {}
  private workspace(): string {
    const id = this.store.state().selectedWorkspaceId;
    if (!id) throw new CoreError("INVALID_INPUT", "Select a channel workspace first.");
    return id;
  }
  private put(record: KeywordRecord) {
    this.store.db.prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(keyOf(record.workspaceId, record.id), JSON.stringify(record));
  }
  list(): KeywordList {
    const workspaceId = this.workspace();
    const now = this.now().getTime();
    const keywords = readKeywords(this.store.db, workspaceId);
    const expired: KeywordRecord[] = [];
    const current = keywords.map((record) => {
      const points = freshPoints(record.points, now);
      if (points.length === record.points.length) return record;
      // Every check saves a point and the results together, so they also expire together.
      const next = { ...record, points, snapshot: points.length ? record.snapshot : null };
      expired.push(next);
      return next;
    });
    if (expired.length) this.store.transaction(() => { for (const record of expired) this.put(record); });
    return {
      keywords: current.sort((a, b) => a.keyword.localeCompare(b.keyword) || a.region.localeCompare(b.region)),
      searchesRemainingToday: searchesLeft(this.store, workspaceId, this.now()),
    };
  }
  async check(input: unknown): Promise<KeywordList> {
    const { keyword, region } = checkKeywordInput.parse(input);
    const { keywords } = this.list();
    const saved = keywords.find((record) => record.keyword === keyword && record.region === region);
    if (!saved && keywords.length >= MAX_KEYWORDS)
      throw new CoreError("INVALID_INPUT", `You can save up to ${MAX_KEYWORDS} keywords. Remove one first.`);
    return this.fetch(saved ?? {
      workspaceId: this.workspace(), id: randomUUID(), keyword, region, addedAt: this.now().toISOString(),
      tracked: true, points: [], snapshot: null,
    }, !saved);
  }
  async recheck(input: unknown): Promise<KeywordList> {
    return this.fetch(this.find(keywordIdInput.parse(input).id), false);
  }
  track(input: unknown): KeywordList {
    const { id, tracked } = trackKeywordInput.parse(input);
    const record = this.find(id);
    this.store.transaction(() => this.put({ ...record, tracked }));
    return this.list();
  }
  remove(input: unknown): KeywordList {
    const record = this.find(keywordIdInput.parse(input).id);
    this.store.transaction(() =>
      this.store.db.prepare("DELETE FROM settings WHERE key=?").run(keyOf(record.workspaceId, record.id)));
    return this.list();
  }
  private find(id: string): KeywordRecord {
    const record = this.list().keywords.find((item) => item.id === id);
    if (!record) throw new CoreError("NOT_FOUND", "That keyword is not saved for this channel.");
    return record;
  }
  private async fetch(record: KeywordRecord, adding: boolean): Promise<KeywordList> {
    const { workspaceId, keyword, region } = record;
    const reader = await this.reader();
    reserveSearch(this.store, workspaceId, this.now());
    const read = async <T>(schema: z.ZodType<T>, ...request: Parameters<PublicReader["get"]>) => {
      const parsed = schema.safeParse(await reader.get(...request));
      if (!parsed.success)
        throw new CoreError("REMOTE_ERROR", "YouTube returned invalid search results. Your saved keywords are unchanged.");
      return parsed.data;
    };
    const found = (await read(searchPage, "search", {
      part: "snippet", type: "video", q: keyword, regionCode: region, order: "relevance", maxResults: String(KEYWORD_RESULTS),
    })).items;
    const ids = [...new Set(found.map((item) => item.id.videoId))];
    const mine = found.find((item) => item.snippet.channelId === reader.ownChannelId)?.id.videoId;
    const wanted = [...new Set([...ids.slice(0, KEYWORD_TOP), ...(mine ? [mine] : [])])];
    const videos = wanted.length
      ? (await read(videoPage, "videos", { part: "snippet,statistics", id: wanted.join(",") })).items : [];
    const top = ids.slice(0, KEYWORD_TOP).flatMap((id) => videos.find((video) => video.id === id) ?? []);
    const owners = [...new Set(top.map((video) => video.snippet.channelId))];
    const channels = new Map((owners.length
      ? (await read(channelPage, "channels", { part: "statistics", id: owners.join(",") })).items : [])
      .map((channel) => [channel.id, channel.statistics]));
    reader.assertCurrent();
    if (this.workspace() !== workspaceId) throw new CoreError("CANCELLED", "The selected channel changed. Try again.");
    const at = this.now().toISOString();
    const position = mine ? ids.indexOf(mine) + 1 : null;
    const title = videos.find((video) => video.id === mine)?.snippet.title;
    const next = keywordRecord.parse({
      ...record,
      points: addPoint(record.points, { at, position, results: ids.length }),
      snapshot: {
        checkedAt: at,
        best: mine && position ? { position, id: mine, title: title ?? "Your video" } : null,
        top: top.map(({ id, snippet, statistics }) => {
          const owner = channels.get(snippet.channelId);
          return {
            id, title: snippet.title, channelTitle: snippet.channelTitle, publishedAt: snippet.publishedAt,
            views: statistics?.viewCount ?? null,
            subscribers: owner?.hiddenSubscriberCount ? null : owner?.subscriberCount ?? null,
            own: snippet.channelId === reader.ownChannelId,
          };
        }),
      },
    });
    while (JSON.stringify(next).length > MAX_CHARACTERS && next.points.length > 2) next.points.shift();
    this.store.transaction(() => {
      // The keyword may have been removed while the search was running.
      if (!adding && !readKeywords(this.store.db, workspaceId).some((item) => item.id === next.id))
        throw new CoreError("CANCELLED", "That keyword was removed.");
      this.put(next);
    });
    return this.list();
  }
}
