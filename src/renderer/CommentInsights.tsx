import { useState } from "react";
import { commentInsights, MIN_TOPIC_VIEWERS, type InsightKind } from "../shared/comment-insights";
import type { InboxItem } from "../shared/comments";
import { useIdeaCapture } from "./IdeaEditor";

const PAGE = 8;
const KINDS: { kind: InsightKind; title: string }[] = [
  { kind: "question", title: "Questions" },
  { kind: "request", title: "Requests" },
  { kind: "problem", title: "Problems" },
];
/** What saved comments ask for. Word rules on this computer: no AI, no requests. */
export function CommentInsights({ items, titles, disabled, onOpen }: {
  items: InboxItem[];
  titles: ReadonlyMap<string, string>;
  disabled: boolean;
  onOpen: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<InsightKind>("question");
  const [waiting, setWaiting] = useState(false);
  const [topic, setTopic] = useState("");
  const [shown, setShown] = useState(PAGE);
  const capture = useIdeaCapture();
  const result = open ? commentInsights(items, [...titles.values()]) : null;
  const chosen = result?.topics.find(item => item.phrase === topic);
  const inScope = (result?.insights ?? []).filter(item =>
    (!waiting || item.answered === false) && (!chosen || chosen.threadIds.includes(item.threadId)));
  const matching = inScope.filter(item => item.kind === kind);
  return <details className="comment-insights" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>What viewers ask for</summary>
    {result && <section aria-label="What viewers ask for">
      {capture.editor}
      <p className="field-note">Found in {result.comments} saved {result.comments === 1 ? "comment" : "comments"} with
        word rules made for English. Some will be missed or misread, so each one links to its comment.</p>
      <h3>Topics several viewers raise</h3>
      {!result.topics.length ? <p>No topic comes from {MIN_TOPIC_VIEWERS} or more viewers yet. Load more threads to look further back.</p> :
        <div className="topic-list" role="group" aria-label="Topics">
          {result.topics.map(item => <button type="button" key={item.phrase} className="topic-chip"
            aria-pressed={item.phrase === topic}
            onClick={() => { setTopic(item.phrase === topic ? "" : item.phrase); setShown(PAGE); }}>
            {item.phrase} <small>{item.viewers} viewers</small></button>)}
        </div>}
      {chosen && <p>{chosen.viewers} viewers mention “{chosen.phrase}”, {chosen.asks} of them with a question, request or problem.
        {" "}{chosen.covered ? <>Your video “{chosen.covered}” mentions it in its title.</>
          : <strong>None of your synced titles mention it.</strong>}{" "}
        <button type="button" className="button secondary" onClick={() => capture.start(
          `${chosen.viewers} viewers mentioned “${chosen.phrase}” in comments.\n${result.insights
            .filter(item => chosen.threadIds.includes(item.threadId)).slice(0, 5).map(item => `- ${item.text}`).join("\n")}`)}>
          Save an idea</button></p>}
      <div className="youtube-actions" role="group" aria-label="Kind of comment">
        {KINDS.map(item => <button type="button" key={item.kind} className="button secondary" aria-pressed={item.kind === kind}
          onClick={() => { setKind(item.kind); setShown(PAGE); }}>
          {item.title} ({inScope.filter(entry => entry.kind === item.kind).length})</button>)}
        <label className="desk-check"><input type="checkbox" checked={waiting}
          onChange={e => { setWaiting(e.target.checked); setShown(PAGE); }}/> <span>Only without my reply</span></label>
      </div>
      {!matching.length ? <p role="status">None found in these comments.</p> :
        <ul className="suggestion-list" aria-label="Comments found">
          {matching.slice(0, shown).map(item => <li key={`${item.threadId}-${item.kind}`}>
            <div><strong>{item.text}</strong>
              <p>{item.videoId ? titles.get(item.videoId) ?? item.videoId : "Not attached to a video"}
                {" · "}{new Date(item.publishedAt).toLocaleDateString()}
                {" · "}{item.answered === null ? "reply unknown" : item.answered ? "you replied" : "no reply from you"}</p></div>
            <div className="youtube-actions">
              {item.videoId && <button type="button" className="button secondary" disabled={disabled}
                aria-label={`Open comment: ${item.text}`} onClick={() => onOpen(item.threadId)}>Open</button>}
              <button type="button" className="button secondary" aria-label={`Save an idea from: ${item.text}`}
                onClick={() => capture.start(`A viewer wrote: “${item.text}”`)}>Save an idea</button>
            </div>
          </li>)}
        </ul>}
      {matching.length > shown && <button type="button" className="button secondary"
        onClick={() => setShown(count => count + PAGE)}>Show more ({matching.length - shown} left)</button>}
    </section>}
  </details>;
}
