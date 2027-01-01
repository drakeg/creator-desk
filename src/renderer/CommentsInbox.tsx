import { useEffect, useRef, useState } from "react";
import type {
  InboxFilter, InboxItem, InboxSnapshot, InboxSort, RefreshCommentsInput, ThreadReplies,
} from "../shared/comments";
import { commentReplyContext, REFRESH_DEPTHS, selectInboxItems } from "../shared/comments";
import type { Result } from "../shared/contracts";
import { ownedShortsUploads } from "../shared/owned-shorts";
import type { CommentCheckState, PostReplyResult, ReplyRecord } from "../shared/comment-replies";
import type { ShortsState } from "../shared/shorts";
import type { YouTubeState } from "../shared/youtube";
import { CommentInsights } from "./CommentInsights";
import { CommentReply } from "./CommentReply";
import { CommentCheckControl, ReplySettings } from "./CommentSettings";

const PAGE = 50;
const DAY = 86_400_000;
type Replies = Omit<ThreadReplies, "inbox">;

const OUTCOMES: Record<PostReplyResult["outcome"], string> = {
  verified: "Your reply is on YouTube.",
  accepted: "YouTube accepted your reply, but it does not show in the thread yet. Check again in a few minutes.",
  uncertain: "YouTube has not confirmed this reply. Nothing will be sent again automatically. Check again in a few minutes.",
  existing: "Your channel's reply is already in this conversation, so nothing new was posted.",
};
/** Changes made by a refresh that the creator would otherwise not notice. */
function missingNotice(before: InboxSnapshot | null, next: InboxSnapshot): string {
  const kept = new Set(next.items.map(item => item.id));
  const missing = before?.channelId === next.channelId && next.items.length < 500
    ? before.items.filter(item => !kept.has(item.id)).length : 0;
  return missing ? `YouTube no longer returns ${missing} saved ${missing === 1 ? "conversation" : "conversations"}. ` +
    "They may be deleted, hidden or held for review." : "";
}

/** Channel-scoped triage. Replies are posted only from a reviewed, confirmed composer. */
export function CommentsInbox() {
  const [inbox, setInbox] = useState<InboxSnapshot | null>(null);
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const [filter, setFilter] = useState<InboxFilter>("new");
  const [query, setQuery] = useState("");
  const [videoId, setVideoId] = useState("");
  const [since, setSince] = useState("");
  const [sort, setSort] = useState<InboxSort>("attention");
  const [depth, setDepth] = useState<RefreshCommentsInput["threads"]>(100);
  const [limit, setLimit] = useState(PAGE);
  const [replies, setReplies] = useState<Record<string, Replies>>({});
  const [undo, setUndo] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connection, setConnection] = useState<YouTubeState | null>(null);
  const [providers, setProviders] = useState<ShortsState["providers"] | null>(null);
  const [records, setRecords] = useState<ReplyRecord[]>([]);
  const [checks, setChecks] = useState<CommentCheckState | null>(null);
  const current = useRef<InboxSnapshot | null>(null);
  const working = useRef(false);
  useEffect(() => { current.current = inbox; }, [inbox]);
  useEffect(() => {
    let active = true;
    void window.desktop.getCommentsInbox()
      .then(r => {
        if (!active) return;
        if (r.ok) setInbox(r.value);
        else setError(r.error.message);
      })
      .catch(() => { if (active) setError("Your saved comments could not be opened."); })
      .finally(() => { if (active) setLoading(false); });
    // Titles only label comments. Without synced uploads, video IDs are shown.
    void Promise.all([window.desktop.getYouTube(), window.desktop.getChannelHistory()])
      .then(([youtube, history]) => {
        if (active && youtube.ok) setConnection(youtube.value);
        if (active && youtube.ok && history.ok)
          setTitles(new Map(ownedShortsUploads(youtube.value, history.value).map(v => [v.id, v.title])));
      })
      .catch(() => {});
    void window.desktop.listCommentReplies()
      .then(r => { if (active && r.ok) setRecords(r.value); }).catch(() => {});
    void window.desktop.shorts.get()
      .then(r => { if (active && r.ok) setProviders(r.value.providers); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!connection?.editingPending) return;
    let active = true;
    const timer = setInterval(() => {
      void window.desktop.getYouTube()
        .then(r => { if (active && r.ok) setConnection(r.value); }).catch(() => {});
    }, 900);
    return () => { active = false; clearInterval(timer); };
  }, [connection?.editingPending]);
  // Shows what a scheduled check saved. Reading this status never contacts YouTube.
  useEffect(() => {
    let active = true;
    async function poll() {
      const status = await window.desktop.getCommentChecks();
      if (!active || !status.ok) return;
      setChecks(status.value);
      const shown = current.current;
      if (!status.value.lastCheckedAt || status.value.lastCheckedAt === shown?.fetchedAt || working.current) return;
      const saved = await window.desktop.getCommentsInbox();
      if (!active || !saved.ok || !saved.value || working.current) return;
      const next = saved.value;
      setInbox(next);
      const before = new Map(shown?.items.map(item => [item.id, item]));
      const same = new Set(next.items.filter(item => {
        const old = before.get(item.id);
        return old?.updatedAt === item.updatedAt && old.replyCount === item.replyCount;
      }).map(item => item.id));
      setReplies(all => Object.fromEntries(Object.entries(all).filter(([id]) => same.has(id))));
      if (shown) setNotice(missingNotice(shown, next));
    }
    const update = () => void poll().catch(() => {});
    update();
    const timer = setInterval(update, 5000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  async function run<T>(
    label: string, call: () => Promise<Result<T>>, done: (value: T) => void, failed: string,
  ) {
    working.current = true;
    setBusy(label); setError(""); setNotice("");
    try {
      const r = await call();
      if (r.ok) done(r.value);
      else setError(r.error.message);
    } catch { setError(failed); }
    finally { working.current = false; setBusy(""); }
  }
  const refresh = () => run("refresh", () => window.desktop.refreshComments({ threads: depth }), value => {
    setInbox(value); setReplies({}); setUndo([]); setNotice(missingNotice(inbox, value));
  }, "Comments could not be refreshed. Existing data is preserved.");
  const mark = (ids: string[], unread: boolean) => run("mark",
    () => window.desktop.markComments({ ids, unread }), value => {
      setInbox(value);
      setUndo(unread ? [] : ids);
      setNotice(`${ids.length} ${ids.length === 1 ? "comment" : "comments"} marked ${unread ? "new" : "reviewed"}.`);
    }, "Could not update these comments.");
  const showThread = (id: string, { inbox: next, ...rest }: ThreadReplies) => {
    setInbox(next);
    setReplies(all => ({ ...all, [id]: rest }));
  };
  const loadReplies = (id: string) => run(id, () => window.desktop.getCommentReplies({ id }),
    value => showThread(id, value), "Replies could not be loaded. Your inbox is unchanged.");
  const showResult = (id: string, value: PostReplyResult) => {
    setInbox(value.inbox); setRecords(value.records); setNotice(OUTCOMES[value.outcome]);
    // Replies loaded earlier no longer show the whole conversation.
    setReplies(all => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)));
  };
  async function copyContext(item: InboxItem) {
    setError(""); setNotice("");
    try {
      await navigator.clipboard.writeText(commentReplyContext(item));
      setNotice(`Copied context for ${item.author || "YouTube viewer"}. Write and post your reply manually on YouTube.`);
    } catch {
      setError("Could not copy this comment. Clipboard access may be unavailable.");
    }
  }
  /** Changing what is listed starts again from the first page of results. */
  function choose<T>(set: (value: T) => void) {
    return (value: T) => { set(value); setLimit(PAGE); };
  }
  const items = inbox?.items ?? [];
  const matching = selectInboxItems(items, filter, query, sort, { videoId, since, titles });
  const displayed = matching.slice(0, limit);
  const unread = matching.filter(item => item.unread).map(item => item.id);
  const videos = [...new Set(items.flatMap(item => item.videoId ?? []))]
    .map(id => ({ id, title: titles.get(id) ?? id }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const filters: { value: InboxFilter; title: string; count: number }[] = [
    { value: "new", title: "New / updated", count: items.filter(i => i.unread).length },
    { value: "unanswered", title: "Needs response", count: items.filter(i => i.response === "unanswered").length },
    { value: "responded", title: "Responded", count: items.filter(i => i.response === "responded").length },
    { value: "unknown", title: "Review replies", count: items.filter(i => i.response === "unknown").length },
    { value: "all", title: "All", count: items.length },
  ];
  return <section className="research-content" aria-label="Channel comments inbox">
    <div className="studio-intro">
      <h2>Comments that need your attention</h2>
      <p>Review recent activity and conversations awaiting a reply, using data from your connected channel.
        Nothing is posted until you review and confirm a reply.</p>
    </div>
    <div className="youtube-actions">
      <button className="button primary" type="button" disabled={!!busy}
        onClick={() => void refresh()}>{busy === "refresh" ? "Refreshing…" : "Refresh comments"}</button>
      <label htmlFor="comment-depth">Load</label>
      <select id="comment-depth" value={depth} disabled={!!busy}
        onChange={e => setDepth(REFRESH_DEPTHS.find(n => n === Number(e.target.value)) ?? 100)}>
        {REFRESH_DEPTHS.map(n => <option value={n} key={n}>Newest {n} threads</option>)}
      </select>
    </div>
    {checks && <CommentCheckControl checks={checks} disabled={!!busy || !connection?.snapshot}
      onChange={minutes => void run("checks", () => window.desktop.setCommentChecks({ minutes }), setChecks,
        "This setting could not be saved.")}/>}
    <ReplySettings connection={connection} providers={providers} busy={!!busy}
      onAllow={() => void run("allow", () => window.desktop.enableYouTubeEditing(), setConnection,
        "Could not start Google authorization.")}
      perform={operation => run("provider", operation, state => setProviders(state.providers),
        "The AI provider could not be changed.")}/>
    {items.length > 0 && <CommentInsights items={items} titles={titles} disabled={!!busy}
      onOpen={id => void run("open", () => window.desktop.openComment({ id }), () => {},
        "Could not open this comment on YouTube.")}/>}
    <div className="desk-filters">
      <label>Show
        <select value={filter} onChange={e => choose(setFilter)(e.target.value as InboxFilter)}>
          {filters.map(f => <option value={f.value} key={f.value}>{f.title} ({f.count})</option>)}
        </select></label>
      <label>Search loaded comments
        <input type="search" value={query} maxLength={100} placeholder="Author, text or video"
          onChange={e => choose(setQuery)(e.target.value)}/></label>
      <label>Video
        <select value={videoId} onChange={e => choose(setVideoId)(e.target.value)}>
          <option value="">All videos</option>
          {videos.map(v => <option value={v.id} key={v.id}>{v.title}</option>)}
        </select></label>
      <label>Last activity
        <select defaultValue="" onChange={e => choose(setSince)(e.target.value
          ? new Date(Date.now() - Number(e.target.value) * DAY).toISOString() : "")}>
          <option value="">Any time</option>
          <option value="7">Past 7 days</option>
          <option value="30">Past 30 days</option>
          <option value="90">Past 90 days</option>
        </select></label>
      <label>Order
        <select value={sort} onChange={e => choose(setSort)(e.target.value as InboxSort)}>
          <option value="attention">Needs attention first</option>
          <option value="recent">Most recently updated</option>
        </select></label>
    </div>
    {error && <p role="alert" className="alert">{error}</p>}
    {notice && <p role="status">{notice}{" "}
      {undo.length > 0 && <button className="button secondary" type="button" disabled={!!busy}
        onClick={() => void mark(undo, true)}>Undo</button>}</p>}
    {loading && <p role="status">Loading saved comments…</p>}
    {inbox ? <p className="field-note" role="status">
      Last refreshed {new Date(inbox.fetchedAt).toLocaleString()}.
      {" "}{items.length} threads saved{inbox.complete ? "." : "; YouTube has older threads that this refresh did not load."}
      {" "}{matching.length} match your filters.
      Filters, search and order do not request more data from YouTube.
    </p> : !loading && <p className="field-note">Choose Refresh comments to load a recent snapshot.
      Refresh requires your own connected and synced YouTube channel.</p>}
    {unread.length > 1 && <div className="youtube-actions">
      <button className="button secondary" type="button" disabled={!!busy}
        onClick={() => void mark(unread, false)}>Mark all {unread.length} matching as reviewed</button>
    </div>}
    {!loading && inbox && !items.length && <p>The last refresh worked, but YouTube returned no viewer comments for this channel.
      Comments that are deleted, hidden, held for review or turned off are not included.</p>}
    {!loading && inbox && items.length > 0 && !matching.length && <p>No comments match the selected filter and search in the current snapshot.</p>}
    <div className="research-results">
      {displayed.map(item => {
        const thread = replies[item.id];
        const stale = item.checkedAt && item.checkedAt !== inbox?.fetchedAt;
        return <article className="change-card research-result" key={item.id}
          aria-label={`Comment by ${item.author || "YouTube viewer"}`}>
          <div className="change-card-heading">
            <h3>{item.author || "YouTube viewer"}</h3>
            <span>{item.unread ? "New / updated" : "Reviewed"}</span>
          </div>
          <p className="field-note">{item.videoId ? `On: ${titles.get(item.videoId) ?? item.videoId}` : "Not attached to a video"}
            {" · "}Published: {new Date(item.publishedAt).toLocaleString()}
            {" · "}Last seen update: {new Date(item.updatedAt).toLocaleString()}
            {stale && ` · Last checked ${new Date(item.checkedAt!).toLocaleDateString()}, not in the latest refresh`}</p>
          <p>{item.text || "(No text available)"}</p>
          <p><strong>Response:</strong> {item.response === "unanswered" ? "No channel reply in this thread" :
            item.response === "responded" ? "Channel replied" : "Unknown. YouTube returned only some replies"}
            {" · "}{item.replyCount} total replies
            {item.repliesCheckedAt && ` · All replies checked ${new Date(item.repliesCheckedAt).toLocaleDateString()}`}</p>
          {thread && <div className="comment-replies">
            {!thread.complete && <p className="field-note">Showing the first {thread.replies.length} replies. Open the thread on YouTube for the rest.</p>}
            {thread.replies.length ? <ul aria-label="Replies">
              {thread.replies.map(reply => <li key={reply.id}>
                <strong>{reply.author || "YouTube viewer"}{reply.fromChannel && " (your channel)"}</strong>
                <small>{new Date(reply.publishedAt).toLocaleString()}</small>
                <p>{reply.text || "(No text available)"}</p>
              </li>)}
            </ul> : <p className="field-note">YouTube returned no replies for this thread.</p>}
          </div>}
          <div className="youtube-actions">
            {item.replyCount > 0 && <button className="button secondary" type="button" disabled={!!busy}
              onClick={() => void loadReplies(item.id)}>{busy === item.id ? "Loading replies…" :
                thread ? "Reload replies" : "Show all replies"}</button>}
            {item.videoId && <button className="button secondary" type="button" disabled={!!busy}
              onClick={() => void run("open", () => window.desktop.openComment({ id: item.id }), () => {},
                "Could not open this comment on YouTube.")}>Open on YouTube</button>}
            <button className="button secondary" type="button"
              onClick={() => void copyContext(item)}>Copy reply context</button>
            <button className="button secondary" type="button" disabled={!!busy}
              onClick={() => void mark([item.id], !item.unread)}>{item.unread ? "Mark reviewed" : "Mark as new"}</button>
          </div>
          <CommentReply item={item} connection={connection} busy={busy} run={run}
            videoTitle={item.videoId ? titles.get(item.videoId) ?? item.videoId : "Not attached to a video"}
            records={records.filter(record => record.threadId === item.id)} provider={providers?.replies}
            onResult={value => showResult(item.id, value)} onThread={value => showThread(item.id, value)}/>
        </article>;
      })}
    </div>
    {matching.length > displayed.length && <button className="button secondary" type="button"
      onClick={() => setLimit(limit + PAGE)}>Show more ({matching.length - displayed.length} left)</button>}
  </section>;
}
