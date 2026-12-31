import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import { inboxEntry, inboxSnapshot, MAX_INBOX_THREADS, type InboxItem, type InboxSnapshot } from "../../shared/comments";
import { checkSetting, isUnresolved, replyRecord, type ReplyRecord } from "../../shared/comment-replies";

// Every saved setting must stay under the 10,000-character limit that is enforced
// when the database is opened, backed up or restored. One row per thread keeps a
// busy channel's inbox inside it.
const MAX_CHARACTERS = 9500;
const LEGACY = "comments-inbox:";
const META = "comment-inbox:";
const THREAD = "comment-thread:";
const REPLY = "comment-reply:";
export const CHECKS = "comment-checks:";
export const MAX_REPLY_RECORDS = 500;
const inboxMeta = z.object({
  workspaceId: z.uuid(),
  channelId: inboxSnapshot.shape.channelId,
  fetchedAt: inboxSnapshot.shape.fetchedAt,
  complete: z.boolean(),
}).strict();
type Row = { key: string; value: string };
const invalid = () => new CoreError("INVALID_BACKUP", "The saved comments inbox is invalid.");

// Thread IDs may contain LIKE wildcards, so prefixes are compared literally.
function rows(db: DatabaseSync, prefix: string): Row[] {
  return db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=? ORDER BY key")
    .all(prefix.length, prefix).map((row) => ({ key: String(row.key), value: String(row.value) }));
}
function parse<T>(schema: z.ZodType<T>, value: string): T {
  let decoded: unknown;
  try { decoded = JSON.parse(value); } catch { throw invalid(); }
  const parsed = schema.safeParse(decoded);
  if (!parsed.success) throw invalid();
  return parsed.data;
}
function encode(item: InboxItem): string {
  let text = item.text;
  let value = JSON.stringify(item);
  // Escaped characters can take up to six times their length.
  while (value.length > MAX_CHARACTERS) {
    text = text.slice(0, Math.floor(text.length * 0.8));
    value = JSON.stringify({ ...item, text });
  }
  return value;
}

export function readInbox(db: DatabaseSync, workspaceId: string): InboxSnapshot | null {
  const saved = rows(db, `${META}${workspaceId}`)[0];
  if (!saved) return null;
  const meta = parse(inboxMeta, saved.value);
  if (meta.workspaceId !== workspaceId) throw invalid();
  const prefix = `${THREAD}${workspaceId}:`;
  const items = rows(db, prefix).map(({ key, value }) => {
    const item = parse(inboxEntry, value);
    if (key !== prefix + item.id) throw invalid();
    return item;
  });
  if (items.length > MAX_INBOX_THREADS) throw invalid();
  items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id));
  return { channelId: meta.channelId, fetchedAt: meta.fetchedAt, complete: meta.complete, items };
}

/** When this channel's comments were last refreshed, without loading the threads. */
export function readInboxTime(db: DatabaseSync, workspaceId: string, channelId: string): string | null {
  const saved = rows(db, `${META}${workspaceId}`)[0];
  const meta = saved ? parse(inboxMeta, saved.value) : null;
  return meta?.channelId === channelId ? meta.fetchedAt : null;
}

/** Local record of reply attempts, newest first. */
export function readReplies(db: DatabaseSync, workspaceId: string): ReplyRecord[] {
  const prefix = `${REPLY}${workspaceId}:`;
  return rows(db, prefix).map(({ key, value }) => {
    const record = parse(replyRecord, value);
    if (key !== prefix + record.id) throw invalid();
    return record;
  }).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
export function writeReply(db: DatabaseSync, workspaceId: string, record: ReplyRecord): void {
  const prefix = `${REPLY}${workspaceId}:`;
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(prefix + record.id, JSON.stringify(replyRecord.parse(record)));
  const saved = db.prepare("SELECT count(*) AS n FROM settings WHERE substr(key,1,?)=?").get(prefix.length, prefix);
  if (Number(saved?.n) <= MAX_REPLY_RECORDS) return;
  // Unconfirmed attempts are what prevents a duplicate post, so they are never dropped.
  for (const old of readReplies(db, workspaceId).slice(MAX_REPLY_RECORDS))
    if (!isUnresolved(old)) db.prepare("DELETE FROM settings WHERE key=?").run(prefix + old.id);
}

/** Replaces the workspace's saved inbox. Call inside a transaction. */
export function writeInbox(db: DatabaseSync, workspaceId: string, value: InboxSnapshot): void {
  const { items, ...meta } = inboxSnapshot.parse(value);
  const prefix = `${THREAD}${workspaceId}:`;
  db.prepare("DELETE FROM settings WHERE substr(key,1,?)=?").run(prefix.length, prefix);
  const write = db.prepare(
    "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  );
  write.run(META + workspaceId, JSON.stringify(inboxMeta.parse({ workspaceId, ...meta })));
  for (const item of items) write.run(prefix + item.id, encode(item));
}

export function validateComments(db: DatabaseSync, workspaces: { id: string }[]) {
  const known = new Set(workspaces.map(({ id }) => id));
  const saved = new Set(rows(db, META).map(({ key }) => key.slice(META.length)));
  for (const id of saved) {
    if (!known.has(id)) throw invalid();
    readInbox(db, id);
  }
  for (const { key } of rows(db, THREAD))
    if (!saved.has(key.slice(THREAD.length, THREAD.length + 36))) throw invalid();
  const replied = new Set(rows(db, REPLY).map(({ key }) => key.slice(REPLY.length, REPLY.length + 36)));
  for (const id of replied) {
    if (!known.has(id)) throw invalid();
    readReplies(db, id);
  }
  for (const { key, value } of rows(db, CHECKS)) {
    const { workspaceId } = parse(checkSetting, value);
    if (key !== CHECKS + workspaceId || !known.has(workspaceId)) throw invalid();
  }
}

/** Versions 0.15.0 to 0.16.1 saved the whole inbox in one setting. Past roughly 40
 * comments it exceeded the size limit, so the app could no longer open or back up.
 * The inbox is a copy of YouTube data: anything unreadable is dropped, not fatal. */
export function migrateLegacyInbox(db: DatabaseSync): void {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='settings'").get()) return;
  const legacy = rows(db, LEGACY);
  if (!legacy.length) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { key, value } of legacy) {
      const id = key.slice(LEGACY.length);
      let decoded: unknown = null;
      try { decoded = JSON.parse(value); } catch { /* Dropped below. */ }
      const snapshot = inboxSnapshot.safeParse(decoded);
      if (snapshot.success && db.prepare("SELECT 1 FROM workspaces WHERE id=?").get(id) &&
          !rows(db, META + id).length)
        writeInbox(db, id, snapshot.data);
      db.prepare("DELETE FROM settings WHERE key=?").run(key);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
