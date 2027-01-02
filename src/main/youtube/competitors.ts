import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import {
  addCompetitorInput, addReading, competitorChanges, competitorCheckSetting, competitorEvent, competitorIdInput,
  competitorRecord, competitorTrack, parseChannelReference, samePicture, viewRate,
  COMPETITOR_CHECKS_PER_DAY, COMPETITOR_VIDEOS, MAX_COMPETITORS, MAX_COMPETITOR_EVENTS, MAX_THUMBNAILS,
  SNAPSHOT_DAYS, THUMBNAIL_VIDEOS,
  type ChannelReference, type CompetitorEvent, type CompetitorList, type CompetitorRecord, type CompetitorTrack,
} from "../../shared/competitors";
import type { Store } from "../storage/store";
import { GoogleError } from "./http";
import { youtubeDurationSeconds } from "./report-data";

const MAX_CHARACTERS = 9500;
const keyOf = (workspace: string, channel: string) => `competitor:${workspace}:${channel}`;
const trackKey = (workspace: string, channel: string) => `competitor-track:${workspace}:${channel}`;
const eventKey = (workspace: string, id: string) => `competitor-event:${workspace}:${id}`;
export const COMPETITOR_CHECKS = "competitor-checks:";
const invalid = () => new CoreError("INVALID_BACKUP", "A saved competitor channel is invalid.");
function readCompetitors(db: DatabaseSync, workspaceId?: string): CompetitorRecord[] {
  return db.prepare("SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key")
    .all(`competitor:${workspaceId ?? ""}%`).map((row) => {
      let decoded: unknown;
      try { decoded = JSON.parse(String(row.value)); } catch { throw invalid(); }
      const parsed = competitorRecord.safeParse(decoded);
      if (!parsed.success || row.key !== keyOf(parsed.data.workspaceId, parsed.data.channelId)) throw invalid();
      return parsed.data;
    });
}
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
const readTracks = (db: DatabaseSync, workspaceId = ""): CompetitorTrack[] =>
  readRows(db, `competitor-track:${workspaceId}`, competitorTrack, (value) => trackKey(value.workspaceId, value.channelId));
const readEvents = (db: DatabaseSync, workspaceId = ""): CompetitorEvent[] =>
  readRows(db, `competitor-event:${workspaceId}`, competitorEvent, (value) => eventKey(value.workspaceId, value.id))
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
export function validateCompetitors(db: DatabaseSync, workspaces: { id: string }[]) {
  const counts = new Map(workspaces.map((workspace) => [workspace.id, 0]));
  for (const record of readCompetitors(db)) {
    const count = counts.get(record.workspaceId);
    if (count === undefined || count >= MAX_COMPETITORS) throw invalid();
    counts.set(record.workspaceId, count + 1);
  }
  const watched = new Set(readCompetitors(db).map((record) => keyOf(record.workspaceId, record.channelId)));
  const events = new Map<string, number>();
  for (const { workspaceId, channelId } of readTracks(db))
    if (!watched.has(keyOf(workspaceId, channelId))) throw invalid();
  for (const { workspaceId, channelId } of readEvents(db)) {
    const count = (events.get(workspaceId) ?? 0) + 1;
    if (!watched.has(keyOf(workspaceId, channelId)) || count > MAX_COMPETITOR_EVENTS) throw invalid();
    events.set(workspaceId, count);
  }
  for (const { workspaceId } of readRows(db, COMPETITOR_CHECKS, competitorCheckSetting, (value) => COMPETITOR_CHECKS + value.workspaceId))
    if (!counts.has(workspaceId)) throw invalid();
}

const count = z.string().regex(/^\d+$/).transform(Number)
  .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
const channelPage = z.object({
  // YouTube omits items entirely when nothing matches.
  items: z.array(z.object({
    id: competitorRecord.shape.channelId,
    snippet: z.object({ title: z.string().min(1).max(250) }),
    statistics: z.object({
      subscriberCount: count.optional(), hiddenSubscriberCount: z.boolean().optional(),
    }).optional(),
    contentDetails: z.object({
      relatedPlaylists: z.object({ uploads: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).optional() }),
    }),
  })).max(1).default([]),
});
const playlistPage = z.object({
  items: z.array(z.object({
    contentDetails: z.object({ videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/) }),
  })).max(COMPETITOR_VIDEOS).default([]),
});
const videoPage = z.object({
  items: z.array(z.object({
    id: z.string(),
    snippet: z.object({
      title: z.string().min(1).max(200),
      channelId: z.string(),
      publishedAt: z.iso.datetime({ offset: true }),
      liveBroadcastContent: z.string().optional(),
    }),
    statistics: z.object({ viewCount: count.optional() }).optional(),
    contentDetails: z.object({ duration: z.string().max(100).optional() }).optional(),
  })).max(COMPETITOR_VIDEOS).default([]),
});
/** An authorized, workspace-bound reader for public YouTube Data API resources. */
export interface PublicReader {
  ownChannelId: string;
  get(resource: "channels" | "playlistItems" | "videos" | "search", params: Record<string, string>): Promise<unknown>;
  /** Fingerprint of a video's current thumbnail. Costs no API quota; null when unavailable. */
  thumbnail?(videoId: string): Promise<string | null>;
  /** Throws when the selected channel or connection changed during the request. */
  assertCurrent(): void;
}
export class Competitors {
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
  private put(key: string, value: string) {
    this.store.db.prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(key, value);
  }
  private checksUsed(workspaceId: string): number {
    const saved = z.object({ date: z.string(), count: z.number().int().nonnegative() })
      .safeParse(this.store.setting<unknown>(`competitor-quota:${workspaceId}`, null));
    return saved.success && saved.data.date === this.now().toISOString().slice(0, 10)
      ? Math.min(saved.data.count, COMPETITOR_CHECKS_PER_DAY) : 0;
  }
  list(): CompetitorList {
    const workspaceId = this.workspace();
    const oldest = this.now().getTime() - SNAPSHOT_DAYS * 86_400_000;
    let records = readCompetitors(this.store.db, workspaceId);
    const expired = records.filter((record) =>
      record.snapshot && Date.parse(record.snapshot.fetchedAt) < oldest);
    if (expired.length) {
      this.store.transaction(() => {
        for (const record of expired)
          this.put(keyOf(workspaceId, record.channelId), JSON.stringify({ ...record, snapshot: null }));
        for (const record of expired) this.drop(trackKey(workspaceId, record.channelId));
      });
      records = readCompetitors(this.store.db, workspaceId);
    }
    let events = readEvents(this.store.db, workspaceId);
    const old = events.filter((event, i) => i >= MAX_COMPETITOR_EVENTS || Date.parse(event.at) < oldest);
    if (old.length) {
      this.store.transaction(() => { for (const event of old) this.drop(eventKey(workspaceId, event.id)); });
      events = events.filter((event) => !old.includes(event));
    }
    const rates = Object.fromEntries(readTracks(this.store.db, workspaceId).flatMap((track) =>
      track.videos.flatMap((video) => {
        const rate = viewRate(video.points);
        return rate ? [[video.id, rate]] : [];
      })));
    return {
      rates, events,
      channels: records.sort((a, b) => a.title.localeCompare(b.title) || a.channelId.localeCompare(b.channelId)),
      checksRemainingToday: COMPETITOR_CHECKS_PER_DAY - this.checksUsed(workspaceId),
    };
  }
  private drop(key: string) {
    this.store.db.prepare("DELETE FROM settings WHERE key=?").run(key);
  }
  markSeen(): CompetitorList {
    const workspaceId = this.workspace();
    this.store.transaction(() => {
      for (const event of readEvents(this.store.db, workspaceId)) if (!event.seen)
        this.put(eventKey(workspaceId, event.id), JSON.stringify({ ...event, seen: true }));
    });
    return this.list();
  }
  async add(input: unknown): Promise<CompetitorList> {
    const reference = parseChannelReference(addCompetitorInput.parse(input).channel)!;
    const { channels } = this.list();
    if ("id" in reference) this.assertNew(reference.id, channels);
    if (channels.length >= MAX_COMPETITORS)
      throw new CoreError("INVALID_INPUT", `You can watch up to ${MAX_COMPETITORS} channels. Remove one first.`);
    return this.fetch(reference, null);
  }
  async refresh(input: unknown): Promise<CompetitorList> {
    const { channelId } = competitorIdInput.parse(input);
    const saved = this.list().channels.find((record) => record.channelId === channelId);
    if (!saved) throw new CoreError("NOT_FOUND", "That channel is not on this watchlist.");
    return this.fetch({ id: channelId }, saved);
  }
  remove(input: unknown): CompetitorList {
    const { channelId } = competitorIdInput.parse(input);
    const workspaceId = this.workspace();
    const result = this.store.transaction(() => {
      this.drop(trackKey(workspaceId, channelId));
      for (const event of readEvents(this.store.db, workspaceId))
        if (event.channelId === channelId) this.drop(eventKey(workspaceId, event.id));
      return this.store.db.prepare("DELETE FROM settings WHERE key=?").run(keyOf(workspaceId, channelId));
    });
    if (!result.changes) throw new CoreError("NOT_FOUND", "That channel is not on this watchlist.");
    return this.list();
  }
  private assertNew(channelId: string, channels: CompetitorRecord[]) {
    if (channels.some((record) => record.channelId === channelId))
      throw new CoreError("INVALID_INPUT", "That channel is already on your watchlist.");
  }
  private async fetch(reference: ChannelReference, saved: CompetitorRecord | null): Promise<CompetitorList> {
    const workspaceId = this.workspace();
    const limit = () => {
      const used = this.checksUsed(workspaceId);
      if (used >= COMPETITOR_CHECKS_PER_DAY)
        throw new CoreError("INVALID_INPUT",
          `Today's limit of ${COMPETITOR_CHECKS_PER_DAY} channel checks is used. It resets at midnight UTC.`);
      return used;
    };
    limit();
    const reader = await this.reader();
    if ("id" in reference && reference.id === reader.ownChannelId) throw this.ownChannel();
    // Reserve before the request: a failed call can still consume Google quota.
    this.store.transaction(() => this.put(`competitor-quota:${workspaceId}`,
      JSON.stringify({ date: this.now().toISOString().slice(0, 10), count: limit() + 1 })));
    const read = async <T>(schema: z.ZodType<T>, ...request: Parameters<PublicReader["get"]>) => {
      const parsed = schema.safeParse(await reader.get(...request));
      if (!parsed.success)
        throw new CoreError("REMOTE_ERROR", "YouTube returned invalid channel data. Your saved watchlist is unchanged.");
      return parsed.data;
    };
    const channel = (await read(channelPage, "channels", {
      part: "snippet,statistics,contentDetails",
      ...("id" in reference ? { id: reference.id } : { forHandle: `@${reference.handle}` }),
    })).items[0];
    if (!channel || ("id" in reference && channel.id !== reference.id))
      throw new CoreError("NOT_FOUND", "YouTube did not find that channel. Check the ID or handle.");
    if (channel.id === reader.ownChannelId) throw this.ownChannel();
    if (!saved) this.assertNew(channel.id, readCompetitors(this.store.db, workspaceId));

    let ids: string[] = [];
    const playlistId = channel.contentDetails.relatedPlaylists.uploads;
    if (playlistId) {
      try {
        ids = [...new Set((await read(playlistPage, "playlistItems", {
          part: "contentDetails", playlistId, maxResults: String(COMPETITOR_VIDEOS),
        })).items.map((item) => item.contentDetails.videoId))];
      } catch (error) {
        // A channel with no public uploads has no readable uploads playlist.
        if (!(error instanceof GoogleError && error.status === 404)) throw error;
      }
    }
    const videos = ids.length ? (await read(videoPage, "videos", {
      part: "snippet,statistics,contentDetails", id: ids.join(","),
    })).items : [];
    const pictures = new Map(await Promise.all(ids.slice(0, THUMBNAIL_VIDEOS).map(async (id) =>
      [id, await reader.thumbnail?.(id).catch(() => null) ?? null] as const)));
    reader.assertCurrent();
    if (this.workspace() !== workspaceId)
      throw new CoreError("CANCELLED", "The selected channel changed. Try again.");
    const now = this.now().toISOString();
    const record = competitorRecord.parse({
      workspaceId, channelId: channel.id, title: channel.snippet.title,
      addedAt: saved?.addedAt ?? now,
      snapshot: {
        fetchedAt: now,
        subscribers: channel.statistics?.hiddenSubscriberCount
          ? null : (channel.statistics?.subscriberCount ?? null),
        videos: videos
          .filter((video) => ids.includes(video.id) && video.snippet.channelId === channel.id &&
            !["live", "upcoming"].includes(video.snippet.liveBroadcastContent ?? "none"))
          .map((video) => ({
            id: video.id, title: video.snippet.title, publishedAt: video.snippet.publishedAt,
            views: video.statistics?.viewCount ?? null,
            durationSeconds: youtubeDurationSeconds(video.contentDetails?.duration),
          })),
      },
    });
    // Settings rows have a hard size limit; shed the oldest uploads in the extreme case.
    while (JSON.stringify(record).length > MAX_CHARACTERS) record.snapshot!.videos.pop();
    const snapshot = record.snapshot!;
    const before = readTracks(this.store.db, workspaceId).find((track) => track.channelId === channel.id)?.videos ?? [];
    const track = competitorTrack.parse({
      workspaceId, channelId: channel.id,
      videos: snapshot.videos.map((video) => {
        const old = before.find((item) => item.id === video.id);
        const thumbnails = old?.thumbnails ?? [];
        const picture = pictures.get(video.id);
        return {
          id: video.id, points: addReading(old?.points ?? [], now, video.views),
          // The newest picture goes last, and one already seen moves there instead of repeating.
          thumbnails: picture
            ? [...thumbnails.filter((item) => !samePicture(item, picture)), picture].slice(-MAX_THUMBNAILS)
            : thumbnails,
        };
      }),
    });
    const changes = competitorChanges(saved?.snapshot ?? null, snapshot, before, track.videos,
      readEvents(this.store.db, workspaceId));
    this.store.transaction(() => {
      this.put(keyOf(workspaceId, channel.id), JSON.stringify(record));
      this.put(trackKey(workspaceId, channel.id), JSON.stringify(track));
      for (const change of changes) {
        const event = competitorEvent.parse({
          ...change, id: randomUUID(), workspaceId, channelId: channel.id, seen: false,
        });
        this.put(eventKey(workspaceId, event.id), JSON.stringify(event));
      }
      for (const event of readEvents(this.store.db, workspaceId).slice(MAX_COMPETITOR_EVENTS))
        this.drop(eventKey(workspaceId, event.id));
    });
    return this.list();
  }
  private ownChannel() {
    return new CoreError("INVALID_INPUT", "That is your connected channel. Its analytics are in Dashboard.");
  }
}
