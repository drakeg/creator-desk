import { useEffect, useRef, useState } from "react";
import {
  chapterBreaks, chapterList, chapterProblems, chapterTime, cuesLength, MAX_CHAPTERS, nearestCue, parseChapterTime,
  putChapters, spokenAt, type ChapterSuggestion,
} from "../shared/chapters";
import type { OptimizationResult } from "../shared/optimization";
import type { Cue } from "../shared/shorts";

/** Chapter drafts from a timed transcript. Every start is a moment where someone speaks. */
export function Chapters({ video, cues, description, allowed, disabled, choosing, choose, onUse }: {
  video: OptimizationResult;
  cues: Cue[];
  description: string;
  allowed: boolean;
  disabled: boolean;
  choosing: boolean;
  choose: () => void;
  onUse: (description: string, done: string) => void;
}) {
  const [chapters, setChapters] = useState<ChapterSuggestion[]>([]);
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const length = cuesLength(cues);
  const problems = chapterProblems(chapters, length);
  const sort = (list: ChapterSuggestion[]) => [...list].sort((a, b) => a.start - b.start);
  async function suggest() {
    setBusy(true); setError("");
    try {
      const r = await window.desktop.suggestChapters({ videoId: video.videoId, title: video.title, cues });
      if (!active.current) return;
      if (r.ok) setChapters(r.value);
      else setError(r.error.message);
    } catch { if (active.current) setError("Chapters could not be prepared. Your draft is unchanged."); }
    finally { if (active.current) setBusy(false); }
  }
  function add() {
    setError("");
    const wanted = parseChapterTime(time);
    if (wanted === null || wanted > length) { setError(`Enter a time such as 2:30, up to ${chapterTime(length)}.`); return; }
    const start = nearestCue(cues, wanted);
    if (chapters.some(item => Math.floor(item.start) === Math.floor(start))) {
      setError(`There is already a chapter at ${chapterTime(start)}.`); return;
    }
    setChapters(sort([...chapters, { start, title: "", spoken: spokenAt(cues, start), check: [] }]));
    setTime("");
  }
  return <details className="chapter-editor">
    <summary>Chapters{chapters.length ? ` · ${chapters.length} drafted` : " · from a timed transcript"}</summary>
    {!cues.length ? <>
      <p className="field-note">Choose this video's SRT or VTT file. Chapter times come only from that file, so they always match
        what is said. In YouTube Studio, open the video's Subtitles page to download one.</p>
      <button type="button" className="button secondary" disabled={disabled} onClick={choose}>
        {choosing ? "Opening…" : "Choose SRT or VTT file"}</button>
    </> : <>
      <p className="field-note">Timed transcript added, {chapterTime(length)} long. It must be for the published version of this
        video{allowed ? ". “Suggest with AI” sends the title and transcript passages to your video suggestions provider." : "."}</p>
      <div className="youtube-actions">
        <button type="button" className="button secondary" disabled={disabled || busy}
          onClick={() => { setError(""); setChapters(chapterBreaks(cues)); }}>Start from the longest pauses</button>
        {allowed && <button type="button" className="button secondary" disabled={disabled || busy}
          onClick={() => void suggest()}>{busy ? "Working…" : "Suggest with AI"}</button>}
        {busy && <button type="button" className="button secondary"
          onClick={() => void window.desktop.cancelSuggestions()}>Cancel</button>}
      </div>
      {chapters.length > 0 && <>
        <ol className="chapter-list" aria-label="Chapter drafts">
          {chapters.map((item, i) => <li key={item.start}>
            <span>{chapterTime(item.start)}</span>
            <div>
              <input value={item.title} maxLength={100} aria-label={`Title of the chapter at ${chapterTime(item.start)}`}
                placeholder="Name what happens here"
                onChange={e => setChapters(chapters.map((other, n) => n === i ? { ...other, title: e.target.value, check: [] } : other))}/>
              <p>{item.spoken}</p>
              {item.check.length > 0 && <p><strong>Check before using:</strong> {item.check.join(", ")} not in the transcript.</p>}
            </div>
            <button type="button" className="text-button" aria-label={`Remove the chapter at ${chapterTime(item.start)}`}
              onClick={() => setChapters(chapters.filter((_, n) => n !== i))}>Remove</button>
          </li>)}
        </ol>
        <div className="youtube-actions">
          <label>Add a chapter near <input value={time} placeholder="2:30" size={8}
            onChange={e => setTime(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }}/></label>
          <button type="button" className="button secondary" disabled={!time.trim() || chapters.length >= MAX_CHAPTERS}
            onClick={add}>Add chapter</button>
        </div>
        {problems.length > 0 ? <ul className="field-note" aria-label="Before YouTube will show these chapters">
          {problems.map(problem => <li key={problem}>{problem}</li>)}</ul> : <pre className="suggestion-text">{chapterList(chapters)}</pre>}
        <button type="button" className="button primary" disabled={disabled || problems.length > 0} onClick={() => {
          const { text, replaced } = putChapters(description, chapters);
          if (text.length > 5000) { setError("Your description would pass YouTube's 5,000 characters. Shorten it first."); return; }
          setError("");
          onUse(text, replaced ? `Replaced the ${replaced} chapters in your description draft.` : "Chapters added to your description draft.");
        }}>Put in my description draft</button>
      </>}
    </>}
    {error && <p className="alert" role="alert">{error}</p>}
  </details>;
}
