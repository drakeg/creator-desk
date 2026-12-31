import { useState } from "react";
import type { InboxItem, ThreadReplies } from "../shared/comments";
import {
  isUnresolved, MAX_REPLY, prepareReply, replyText,
  type PostReplyInput, type PostReplyResult, type ReplyRecord,
} from "../shared/comment-replies";
import type { Result } from "../shared/contracts";
import type { AiStatus } from "../shared/shorts";
import type { YouTubeState } from "../shared/youtube";

type Run = <T>(label: string, call: () => Promise<Result<T>>, done: (value: T) => void, failed: string) => Promise<void>;
/** Unsent text survives switching tabs, but is not saved to disk. */
const unsent = new Map<string, string>();
const RESULTS: Record<ReplyRecord["result"], string> = {
  verified: "Posted and confirmed on YouTube",
  accepted: "Accepted by YouTube, not yet confirmed in the thread",
  sending: "Interrupted. This reply may or may not have been posted",
  uncertain: "Not confirmed. This reply may or may not have been posted",
  failed: "Not posted",
};

/** Write, review and post one reply. Posting always needs the second, explicit step. */
export function CommentReply({ item, connection, videoTitle, records, provider, busy, run, onResult, onThread }: {
  item: InboxItem;
  connection: YouTubeState | null;
  videoTitle: string;
  records: ReplyRecord[];
  provider: AiStatus | undefined;
  busy: string;
  run: Run;
  onResult: (value: PostReplyResult) => void;
  onThread: (value: ThreadReplies) => void;
}) {
  const [text, setText] = useState(() => unsent.get(item.id) ?? "");
  const [open, setOpen] = useState(() => unsent.has(item.id));
  const [instructions, setInstructions] = useState("");
  const [review, setReview] = useState<PostReplyInput | null>(null);
  const channel = connection?.snapshot;
  const author = item.author || "YouTube viewer";
  const checked = replyText.safeParse(prepareReply(text));
  const posting = busy === `post:${item.id}`;
  const drafting = busy === `draft:${item.id}`;
  const unresolved = records.some(record => isUnresolved(record) || record.result === "accepted");
  const canDraft = !!provider?.config.allowed;
  function change(value: string) {
    setText(value);
    if (value.trim()) unsent.set(item.id, value);
    else unsent.delete(item.id);
  }
  const draft = () => run(`draft:${item.id}`,
    () => window.desktop.draftCommentReply({ threadId: item.id, instructions }),
    value => { change(value.text); if (value.thread) onThread(value.thread); },
    "The reply could not be drafted.");
  const post = (input: PostReplyInput) => run(`post:${item.id}`,
    () => window.desktop.postCommentReply(input), value => {
      setReview(null);
      if (value.outcome !== "existing") { change(""); setOpen(false); }
      onResult(value);
    }, "The app lost track of this reply. Check the thread on YouTube before posting again.")
    // A refused reply goes back to the editor, with its text kept.
    .finally(() => setReview(null));
  return <>
    {records.length > 0 && <div className="comment-replies">
      <ul aria-label="Replies sent from Creator Desk">
        {records.slice(0, 3).map(record => <li key={record.id}>
          <strong>{RESULTS[record.result]}</strong><small>{new Date(record.at).toLocaleString()}</small>
          <p>{record.text}</p>
        </li>)}
      </ul>
      {unresolved && <button className="button secondary" type="button" disabled={!!busy || !connection?.editingConnected}
        onClick={() => void run(`check:${item.id}`, () => window.desktop.checkCommentReply({ threadId: item.id }),
          onResult, "YouTube could not be checked.")}>
        {busy === `check:${item.id}` ? "Checking YouTube…" : "Check YouTube for this reply"}</button>}
    </div>}
    {!open ? <div className="youtube-actions">
      <button className="button secondary" type="button" onClick={() => setOpen(true)}>Write a reply</button>
    </div> : review ? <section className="optimize-approval" role="dialog" aria-label="Review reply before posting">
      <h4>Post this reply publicly?</h4>
      <dl className="reply-review">
        <dt>As channel</dt><dd>{channel?.title}</dd>
        <dt>On</dt><dd>{videoTitle}</dd>
        <dt>Replying to {author}</dt><dd>{review.commentText || "(No text available)"}</dd>
        <dt>Your reply, exactly as it will appear</dt><dd className="reply-exact">{review.text}</dd>
      </dl>
      <p className="field-note">Creator Desk checks that the comment is still there and unchanged, then sends this reply once.
        If YouTube does not confirm it, nothing is sent again automatically.</p>
      <div className="youtube-actions">
        <button className="button secondary" type="button" disabled={posting}
          onClick={() => setReview(null)}>Keep editing</button>
        <button className="button primary" type="button" disabled={!!busy}
          onClick={() => void post(review)}>{posting ? "Posting…" : "Confirm and post this reply"}</button>
      </div>
    </section> : <div className="reply-editor">
      <label>Your reply to {author}
        <textarea rows={4} value={text} maxLength={MAX_REPLY} disabled={drafting}
          onChange={e => change(e.target.value)}/></label>
      {canDraft && <div className="reply-draft">
        <label>What should the draft say? (optional)
          <input value={instructions} maxLength={500} disabled={drafting}
            placeholder="For example: thank them, the part list is in the description"
            onChange={e => setInstructions(e.target.value)}/></label>
        <p className="field-note">Drafting sends this comment{item.replyCount > 0 && ", up to 10 of its replies"}, the video
          title and your note to {provider.config.model} at {new URL(provider.config.baseURL).host}. Viewer names and
          your Google access are not included. {text.trim() && "The draft replaces your current text."}</p>
        <div className="youtube-actions">
          {drafting ? <button className="button secondary" type="button"
            onClick={() => void window.desktop.cancelCommentDraft()}>Cancel draft</button> :
            <button className="button secondary" type="button" disabled={!!busy}
              onClick={() => void draft()}>Draft with AI</button>}
          {drafting && <span role="status">Drafting. A local model can take a few minutes.</span>}
        </div>
      </div>}
      {text.trim() && !checked.success && <p className="field-note" role="alert">{checked.error.issues[0]?.message}</p>}
      {!connection?.editingConnected && <p className="field-note">To post from here, allow it under “Posting replies” above.
        You can still write a reply and copy it.</p>}
      <div className="youtube-actions">
        <button className="button primary" type="button"
          disabled={!!busy || !checked.success || !channel || !connection?.editingConnected}
          onClick={() => {
            if (checked.success && channel) setReview({
              threadId: item.id, commentId: item.commentId, channelId: channel.id, videoId: item.videoId,
              commentText: item.text, text: checked.data, confirmed: true,
            });
          }}>Review reply</button>
        <button className="button secondary" type="button" disabled={drafting}
          onClick={() => { change(""); setOpen(false); }}>Discard</button>
      </div>
    </div>}
  </>;
}
