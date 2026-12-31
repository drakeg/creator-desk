import { z } from "zod";

const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const timestamp = z.iso.datetime({ offset: true });
const commentId = z.string().min(1).max(200);
export const commentSnippet = z.object({
  authorDisplayName: z.string().max(300),
  authorChannelId: z.object({ value: channelId }).optional(),
  textDisplay: z.string().max(10000).optional(),
  textOriginal: z.string().max(10000).optional(),
  publishedAt: timestamp,
  updatedAt: timestamp,
}).passthrough();
const comment = z.object({ id: commentId, snippet: commentSnippet }).passthrough();
export const threadPage = z.object({
  items: z.array(z.object({
    id: commentId,
    snippet: z.object({
      channelId,
      videoId: videoId.optional(),
      topLevelComment: comment,
      totalReplyCount: z.number().int().nonnegative(),
    }),
    replies: z.object({ comments: z.array(comment).max(100) }).optional(),
  }).passthrough()).max(50),
  nextPageToken: z.string().min(1).max(1000).optional(),
}).passthrough();

export const inboxEntry = z.object({
  id: commentId,
  videoId: videoId.nullable(),
  commentId,
  author: z.string().max(300),
  text: z.string().max(3000),
  publishedAt: timestamp,
  updatedAt: timestamp,
  response: z.enum(["responded", "unanswered", "unknown"]),
  replyCount: z.number().int().nonnegative(),
  unread: z.boolean(),
  /** When this thread was last returned by a refresh. Absent on older saved data. */
  checkedAt: timestamp.optional(),
  /** When every reply was read for this thread, if the creator asked for that. */
  repliesCheckedAt: timestamp.optional(),
}).strict();
export const MAX_INBOX_THREADS = 500;
export const inboxSnapshot = z.object({
  channelId,
  fetchedAt: timestamp,
  complete: z.boolean(),
  items: z.array(inboxEntry).max(MAX_INBOX_THREADS),
}).strict();
export type InboxSnapshot = z.infer<typeof inboxSnapshot>;
export const commentIdInput = z.object({ id: commentId }).strict();
export const REFRESH_DEPTHS = [100, 300, 500] as const;
export const refreshCommentsInput = z.object({ threads: z.literal(REFRESH_DEPTHS) }).strict();
export type RefreshCommentsInput = z.infer<typeof refreshCommentsInput>;
export const markCommentsInput = z.object({
  ids: z.array(commentId).min(1).max(MAX_INBOX_THREADS), unread: z.boolean(),
}).strict();
export type MarkCommentsInput = z.infer<typeof markCommentsInput>;

export const replyPage = z.object({
  items: z.array(comment).max(100),
  nextPageToken: z.string().min(1).max(1000).optional(),
}).passthrough();
export type ThreadReply = {
  id: string; author: string; text: string; publishedAt: string; fromChannel: boolean;
};
export type ThreadReplies = { inbox: InboxSnapshot; replies: ThreadReply[]; complete: boolean };

/** Without every reply, a missing channel reply must stay unknown, not unanswered. */
export function parseReplies(
  pages: z.infer<typeof replyPage>[], ownChannelId: string, complete: boolean,
): { replies: ThreadReply[]; response: InboxItem["response"] } {
  const replies = new Map<string, ThreadReply>();
  for (const { id, snippet } of pages.flatMap(page => page.items)) replies.set(id, {
    id, author: snippet.authorDisplayName,
    text: (snippet.textOriginal ?? snippet.textDisplay ?? "").slice(0, 3000),
    publishedAt: snippet.publishedAt,
    fromChannel: snippet.authorChannelId?.value === ownChannelId,
  });
  const sorted = [...replies.values()].sort((a, b) =>
    a.publishedAt.localeCompare(b.publishedAt) || a.id.localeCompare(b.id));
  return {
    replies: sorted,
    response: sorted.some(reply => reply.fromChannel) ? "responded" : complete ? "unanswered" : "unknown",
  };
}

export type InboxFilter = "new" | "unanswered" | "responded" | "unknown" | "all";
export type InboxSort = "attention" | "recent";
export type InboxItem = InboxSnapshot["items"][number];

/** Local-only triage. A response with unknown coverage must not be called unanswered. */
export function selectInboxItems(
  items: readonly InboxItem[],
  filter: InboxFilter,
  query: string,
  sort: InboxSort,
  scope: { videoId?: string; since?: string; titles?: ReadonlyMap<string, string> } = {},
): InboxItem[] {
  const term = query.trim().toLocaleLowerCase();
  const inScope = (item: InboxItem) =>
    (!scope.videoId || item.videoId === scope.videoId) &&
    (!scope.since || Date.parse(item.updatedAt) >= Date.parse(scope.since));
  const matches = (item: InboxItem) => filter === "all" ||
    (filter === "new" && item.unread) ||
    (filter === "unanswered" && item.response === "unanswered") ||
    (filter === "responded" && item.response === "responded") ||
    (filter === "unknown" && item.response === "unknown");
  const priority = (item: InboxItem) => item.unread
    ? 0 : item.response === "unanswered"
      ? 1 : item.response === "unknown" ? 2 : 3;
  return items.filter(item => inScope(item) && matches(item) &&
    (!term || [item.author, item.text, item.videoId ?? "", scope.titles?.get(item.videoId ?? "") ?? ""]
      .some(value => value.toLocaleLowerCase().includes(term))))
    .sort((a, b) => sort === "attention"
      ? priority(a) - priority(b) ||
        b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)
      : b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

/** Copy only a local, user-selected comment for manual reply preparation.
 * Never construct a write request or expose credentials. */
export function commentReplyContext(item: InboxItem): string {
  return [
    `Author: ${item.author || "YouTube viewer"}`,
    `Comment: ${item.text || "(No text available)"}`,
    `Video ID: ${item.videoId ?? "Unavailable"}`,
    `Comment ID: ${item.commentId}`,
    "Reply draft (review and post manually on YouTube):",
  ].join("\n");
}

export function parseThreads(
  pages: z.infer<typeof threadPage>[],
  ownChannelId: string,
  previous: InboxSnapshot | null,
  complete: boolean,
  fetchedAt: string,
): InboxSnapshot {
  const prior = new Map(previous?.channelId === ownChannelId
    ? previous.items.map(i => [i.id, i]) : []);
  const seen = new Set<string>();
  const items: z.infer<typeof inboxEntry>[] = [];
  let oldest = Infinity;
  for (const page of pages) for (const thread of page.items) {
    if (thread.snippet.channelId !== ownChannelId) continue;
    const top = thread.snippet.topLevelComment;
    oldest = Math.min(oldest, Date.parse(top.snippet.publishedAt));
    if (seen.has(thread.id) || top.snippet.authorChannelId?.value === ownChannelId) continue;
    seen.add(thread.id);
    const replies = thread.replies?.comments ?? [];
    const ownerReplied = replies.some(c => c.snippet.authorChannelId?.value === ownChannelId);
    const response = ownerReplied ? "responded" :
      thread.snippet.totalReplyCount === 0 ? "unanswered" :
      replies.length >= thread.snippet.totalReplyCount ? "unanswered" : "unknown";
    const previousItem = prior.get(thread.id);
    // A changed top-level comment or newly recorded reply deserves review again.
    const updatedAt = [top.snippet.updatedAt, ...replies.map(r => r.snippet.updatedAt)]
      .sort().at(-1) ?? top.snippet.updatedAt;
    // An older time means YouTube returned a different sample of replies, not news.
    const changed = !previousItem || Date.parse(updatedAt) > Date.parse(previousItem.updatedAt) ||
      previousItem.replyCount !== thread.snippet.totalReplyCount;
    // Keep an answer established by reading the replies until the thread changes.
    const verified = response === "unknown" && !changed && previousItem.response !== "unknown"
      ? previousItem : null;
    items.push(inboxEntry.parse({
      id: thread.id, commentId: top.id, videoId: thread.snippet.videoId ?? null,
      author: top.snippet.authorDisplayName,
      text: (top.snippet.textOriginal ?? top.snippet.textDisplay ?? "").slice(0, 3000),
      publishedAt: top.snippet.publishedAt, updatedAt: changed ? updatedAt : previousItem.updatedAt,
      response: verified?.response ?? response, replyCount: thread.snippet.totalReplyCount,
      unread: changed || previousItem.unread,
      checkedAt: fetchedAt,
      ...(verified?.repliesCheckedAt ? { repliesCheckedAt: verified.repliesCheckedAt } : {}),
    }));
  }
  // A shorter refresh says nothing about threads older than the ones it returned.
  if (!complete && previous?.channelId === ownChannelId) {
    const older = previous.items
      .filter(item => !seen.has(item.id) && Date.parse(item.publishedAt) < oldest)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, Math.max(0, MAX_INBOX_THREADS - items.length));
    for (const item of older) items.push({ ...item, checkedAt: item.checkedAt ?? previous.fetchedAt });
  }
  return inboxSnapshot.parse({ channelId: ownChannelId, fetchedAt, complete, items });
}
