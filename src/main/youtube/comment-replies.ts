import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  commentSnippet, inboxSnapshot, replyPage, type InboxItem, type InboxSnapshot,
} from "../../shared/comments";
import {
  isUnresolved, postReplyInput, sameText, threadInput, type PostReplyResult, type ReplyRecord,
} from "../../shared/comment-replies";
import { CoreError } from "../../shared/contracts";
import { readReplies, writeInbox, writeReply } from "../storage/comments";
import type { Store } from "../storage/store";
import { GoogleError, googleJSON, type Transport } from "./http";

const API = "https://www.googleapis.com/youtube/v3/";
/** New replies can take a while to appear in YouTube's lists. */
const SETTLE = 10 * 60_000;
const REPLY_PAGES = 5;
const comment = z.object({
  id: z.string().min(1).max(300),
  snippet: commentSnippet.extend({ parentId: z.string().max(300).optional() }),
}).passthrough();
type Comment = z.infer<typeof comment>;
const target = z.object({
  items: z.array(z.object({
    id: z.string(),
    snippet: z.object({
      channelId: z.string(), videoId: z.string().optional(),
      canReply: z.boolean().optional(),
      totalReplyCount: z.number().int().nonnegative(),
      topLevelComment: comment,
    }),
  })).max(1).default([]),
});
const commentText = (value: Comment) => value.snippet.textOriginal ?? value.snippet.textDisplay ?? "";

export interface ReplyHost {
  connection(): { workspace: string; channelId: string; check: () => void };
  inbox(): InboxSnapshot | null;
  editToken(workspace: string, channelId: string): Promise<string>;
  transport: Transport;
}

/** Posts one reviewed reply at a time. A write is never repeated automatically: an
 * attempt is recorded before it is sent, and settled only by reading YouTube. */
export class CommentReplies {
  constructor(private store: Store, private host: ReplyHost) {}

  list(): ReplyRecord[] {
    const { workspace, channelId } = this.host.connection();
    return readReplies(this.store.db, workspace).filter(record => record.channelId === channelId);
  }

  async post(input: unknown): Promise<PostReplyResult> {
    const approval = postReplyInput.parse(input);
    const { workspace, channelId, check } = this.host.connection();
    const stale = () => new CoreError("INVALID_INPUT",
      "This comment changed since you reviewed it. Refresh comments and review your reply again. Nothing was posted.");
    if (approval.channelId !== channelId)
      throw new CoreError("INVALID_INPUT", "This reply was reviewed for a different channel. Nothing was posted.");
    const item = this.item(approval.threadId);
    if (item.commentId !== approval.commentId || item.videoId !== approval.videoId ||
        item.text !== approval.commentText) throw stale();
    const bearer = await this.host.editToken(workspace, channelId);

    const { thread, replies, complete } = await this.live(item, channelId, bearer);
    check();
    if (thread.canReply === false)
      throw new CoreError("INVALID_INPUT", "YouTube does not allow replies to this comment. Nothing was posted.");
    if (commentText(thread.topLevelComment).slice(0, 3000) !== approval.commentText) throw stale();

    const settled = this.reconcile(item, channelId, replies, complete);
    if (settled || replies.some(reply => sameText(commentText(reply), approval.text)))
      return { outcome: "existing", inbox: this.responded(item, null), records: this.list() };
    const now = Date.now();
    const mine = this.list().filter(record => record.threadId === item.id);
    if (mine.some(isUnresolved))
      throw new CoreError("INVALID_INPUT",
        "An earlier reply to this comment is still unconfirmed. Wait a few minutes, or check it on YouTube, before posting again.");
    if (mine.some(record => record.result !== "failed" && sameText(record.text, approval.text) &&
        now - Date.parse(record.at) < SETTLE))
      throw new CoreError("INVALID_INPUT",
        "You just posted this same reply. YouTube can take a few minutes to show it. Nothing new was posted.");

    let record: ReplyRecord = {
      id: randomUUID(), threadId: item.id, commentId: item.commentId, channelId,
      videoId: item.videoId, text: approval.text, at: new Date(now).toISOString(),
      result: "sending", replyId: null,
    };
    const save = (change: Partial<ReplyRecord>) => {
      record = { ...record, ...change };
      this.store.transaction(() => writeReply(this.store.db, workspace, record));
    };
    save({});
    let posted: Comment;
    try {
      posted = comment.parse(await googleJSON(`${API}comments?part=snippet`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify({ snippet: { parentId: item.commentId, textOriginal: approval.text } }),
      }, this.host.transport));
    } catch (error) {
      // Only a clear refusal proves nothing was posted.
      if (error instanceof GoogleError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        save({ result: "failed" });
        throw new CoreError("REMOTE_ERROR", `YouTube did not accept this reply, so nothing was posted. ${error.message}`);
      }
      save({ result: "uncertain" });
      return { outcome: "uncertain", inbox: this.host.inbox()!, records: this.list() };
    }
    save({ result: "accepted", replyId: posted.id });
    try {
      const url = this.url("comments", { part: "snippet", id: posted.id, textFormat: "plainText" });
      const saved = replyPage.extend({ items: z.array(comment).max(100) })
        .parse(await googleJSON(url, this.auth(bearer), this.host.transport)).items[0];
      if (saved?.id === posted.id && saved.snippet.parentId === item.commentId &&
          saved.snippet.authorChannelId?.value === channelId && sameText(commentText(saved), approval.text))
        save({ result: "verified" });
    } catch { /* YouTube accepted it. The record stays "accepted" until it can be read. */ }
    const inbox = this.responded(item, {
      count: thread.totalReplyCount + 1, updatedAt: posted.snippet.updatedAt,
      seen: thread.totalReplyCount <= item.replyCount,
    });
    return { outcome: record.result === "verified" ? "verified" : "accepted", inbox, records: this.list() };
  }

  /** Looks on YouTube for replies that could not be confirmed. Never posts. */
  async check(input: unknown): Promise<PostReplyResult> {
    const item = this.item(threadInput.parse(input).threadId);
    const { workspace, channelId, check } = this.host.connection();
    const bearer = await this.host.editToken(workspace, channelId);
    const { replies, complete } = await this.live(item, channelId, bearer);
    check();
    const found = this.reconcile(item, channelId, replies, complete);
    return {
      outcome: found ? "verified" : "uncertain",
      inbox: found ? this.responded(item, null) : this.host.inbox()!, records: this.list(),
    };
  }

  private item(id: string): InboxItem {
    const item = this.host.inbox()?.items.find(entry => entry.id === id);
    if (!item) throw new CoreError("NOT_FOUND", "That comment isn't in this channel's inbox. Nothing was posted.");
    return item;
  }
  private url(resource: string, query: Record<string, string>) {
    return `${API}${resource}?${new URLSearchParams(query).toString()}`;
  }
  private auth(bearer: string): RequestInit {
    return { headers: { Authorization: `Bearer ${bearer}` } };
  }

  /** The conversation as it is on YouTube now, with this channel's own replies. */
  private async live(item: InboxItem, channelId: string, bearer: string) {
    const gone = () => new CoreError("NOT_FOUND",
      "YouTube no longer returns this comment. It may be deleted, hidden or held for review. Nothing was posted.");
    try {
      const { items } = target.parse(await googleJSON(this.url("commentThreads", {
        part: "snippet", id: item.id, textFormat: "plainText",
      }), this.auth(bearer), this.host.transport));
      const thread = items[0]?.snippet;
      if (!thread) throw gone();
      if (items[0]!.id !== item.id || thread.channelId !== channelId ||
          thread.topLevelComment.id !== item.commentId || (thread.videoId ?? null) !== item.videoId)
        throw new CoreError("REMOTE_ERROR", "YouTube returned a different conversation. Nothing was posted.");
      const replies: Comment[] = [];
      let next: string | undefined;
      let pages = 0;
      do {
        const page = replyPage.extend({ items: z.array(comment).max(100) })
          .parse(await googleJSON(this.url("comments", {
            part: "snippet", parentId: item.commentId, textFormat: "plainText", maxResults: "100",
            ...(next ? { pageToken: next } : {}),
          }), this.auth(bearer), this.host.transport));
        replies.push(...page.items);
        next = page.nextPageToken;
      } while (next && ++pages < REPLY_PAGES);
      return {
        thread, complete: !next,
        replies: replies.filter(reply => reply.snippet.authorChannelId?.value === channelId),
      };
    } catch (error) {
      if (error instanceof GoogleError && error.status === 404) throw gone();
      if (error instanceof GoogleError)
        throw new CoreError("REMOTE_ERROR", `${error.message} Nothing was posted.`);
      if (error instanceof CoreError) throw error;
      throw new CoreError("REMOTE_ERROR", "YouTube returned invalid comment data. Nothing was posted.");
    }
  }

  /** Settles earlier attempts from what YouTube shows. True if an unconfirmed one was posted. */
  private reconcile(item: InboxItem, channelId: string, replies: Comment[], complete: boolean): boolean {
    const { workspace } = this.host.connection();
    let found = false;
    this.store.transaction(() => {
      for (const record of this.list()) {
        if (record.threadId !== item.id || record.channelId !== channelId ||
            !(isUnresolved(record) || record.result === "accepted")) continue;
        const match = replies.find(reply => record.replyId ? reply.id === record.replyId :
          sameText(commentText(reply), record.text) &&
          Date.parse(reply.snippet.publishedAt) >= Date.parse(record.at) - SETTLE);
        if (match) {
          found ||= isUnresolved(record);
          writeReply(this.store.db, workspace, { ...record, result: "verified", replyId: match.id });
        } else if (isUnresolved(record) && complete && Date.now() - Date.parse(record.at) >= SETTLE)
          writeReply(this.store.db, workspace, { ...record, result: "failed" });
      }
    });
    return found;
  }

  private responded(item: InboxItem, posted: { count: number; updatedAt: string; seen: boolean } | null) {
    return this.store.transaction(() => {
      const { workspace, check } = this.host.connection();
      check();
      const inbox = this.host.inbox()!;
      const next = inboxSnapshot.parse({ ...inbox, items: inbox.items.map(entry => entry.id !== item.id ? entry : {
        ...entry, response: "responded",
        // Your own reply is not news, but a viewer's reply you have not loaded is.
        ...(posted ? {
          replyCount: posted.count, unread: !posted.seen,
          updatedAt: Date.parse(posted.updatedAt) > Date.parse(entry.updatedAt) ? posted.updatedAt : entry.updatedAt,
        } : {}),
      }) });
      writeInbox(this.store.db, workspace, next);
      return next;
    });
  }
}
