import { z } from "zod";
import { inboxEntry, inboxSnapshot, type InboxSnapshot, type ThreadReplies } from "./comments";

const threadId = inboxEntry.shape.id;
const channelId = inboxSnapshot.shape.channelId;
const timestamp = inboxSnapshot.shape.fetchedAt;

/** Kept well below YouTube's own limit so each local record fits one saved setting. */
export const MAX_REPLY = 3000;
/** What the creator reviews is exactly what is sent, so tidy the text before review. */
export function prepareReply(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}
export const replyText = z.string()
  .min(1, "Write a reply first.")
  .max(MAX_REPLY, `Use ${MAX_REPLY.toLocaleString("en-US")} characters or fewer.`)
  .refine(value => prepareReply(value) === value, "Review the reply again before posting.")
  .refine(value => !/\p{Surrogate}/u.test(value) && Array.from(value).every(c =>
    c === "\n" || c === "\t" || (c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)),
  "Remove unsupported characters from the reply.");

export const postReplyInput = z.object({
  threadId,
  commentId: threadId,
  channelId,
  videoId: inboxEntry.shape.videoId,
  /** The comment as it was shown during review. A later edit on YouTube stops the post. */
  commentText: inboxEntry.shape.text,
  text: replyText,
  confirmed: z.literal(true),
}).strict();
export type PostReplyInput = z.infer<typeof postReplyInput>;

export const replyRecord = z.object({
  id: z.uuid(),
  threadId,
  commentId: threadId,
  channelId,
  videoId: inboxEntry.shape.videoId,
  text: z.string().min(1).max(MAX_REPLY),
  at: timestamp,
  /** sending: interrupted before an answer arrived. accepted: YouTube took it, but it
   * could not be read back yet. uncertain: no trustworthy answer. */
  result: z.enum(["sending", "verified", "accepted", "uncertain", "failed"]),
  replyId: z.string().min(1).max(300).nullable(),
}).strict();
export type ReplyRecord = z.infer<typeof replyRecord>;
export const isUnresolved = (record: ReplyRecord) =>
  record.result === "sending" || record.result === "uncertain";

export type PostReplyResult = {
  /** existing: this conversation already had the reply, so nothing new was sent. */
  outcome: "verified" | "accepted" | "uncertain" | "existing";
  inbox: InboxSnapshot;
  records: ReplyRecord[];
};
export const threadInput = z.object({ threadId }).strict();
export const draftReplyInput = z.object({
  threadId, instructions: z.string().trim().max(500),
}).strict();
export type DraftReplyInput = z.infer<typeof draftReplyInput>;
export type DraftReplyResult = { text: string; thread: ThreadReplies | null };
/** Everything an AI provider is given. Names, IDs and account details are left out. */
export type ReplyContext = {
  video: string | null;
  comment: string;
  replies: { from: "channel" | "viewer"; text: string }[];
  instructions: string;
};

/** YouTube may adjust spacing, so compare what a person would read. */
export function sameText(a: string, b: string): boolean {
  const plain = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim();
  return plain(a) === plain(b);
}

export const CHECK_MINUTES = [15, 30, 60, 180] as const;
export const checkMinutes = z.literal(CHECK_MINUTES);
export const setChecksInput = z.object({ minutes: checkMinutes.nullable() }).strict();
export type SetChecksInput = z.infer<typeof setChecksInput>;
export const checkSetting = z.object({
  workspaceId: z.uuid(), channelId, minutes: checkMinutes,
}).strict();
export type CommentCheckState = {
  minutes: SetChecksInput["minutes"];
  checking: boolean;
  /** Stopped until the creator acts, for example when Google access was revoked. */
  paused: boolean;
  lastCheckedAt: string | null;
  nextAt: string | null;
  error: string | null;
};
/** Each check reads two pages, and each page costs one unit of Google's daily quota. */
export const dailyCheckUnits = (minutes: number) => Math.ceil(1440 / minutes) * 2;
