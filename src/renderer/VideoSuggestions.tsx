import { useEffect, useRef, useState } from "react";
import { appendSuggestedTag, type OptimizationDraft, type OptimizationResult } from "../shared/optimization";
import {
  addToDescription, checkTags, MAX_TAGS_LENGTH, MAX_TRANSCRIPT, removeTag, splitTags, tagsLength,
  type SuggestionKind, type Suggestions,
} from "../shared/suggestions";
import type { AiStatus, Cue } from "../shared/shorts";
import { Chapters } from "./Chapters";

/** Kept while the app is open, never saved to disk. */
const transcripts = new Map<string, string>();
const timings = new Map<string, Cue[]>();
const IMPROVES = { clarity: "Clearer", specificity: "More specific", hook: "Stronger hook" };
const LABELS: Record<SuggestionKind, string> = {
  titles: "Suggest titles", description: "Draft a description", tags: "Suggest tag changes",
};

/** Ideas for one video. Every button here edits the local draft only. */
export function VideoSuggestions({ video, draft, provider, disabled, edit }: {
  video: OptimizationResult;
  draft: OptimizationDraft;
  provider: AiStatus | undefined;
  disabled: boolean;
  edit: (field: keyof OptimizationDraft, value: string) => void;
}) {
  const [transcript, setTranscript] = useState(() => transcripts.get(video.videoId) ?? "");
  const [cues, setCues] = useState(() => timings.get(video.videoId) ?? []);
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState<SuggestionKind | "file" | "">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<Partial<Record<SuggestionKind, Suggestions>>>({});
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // Suggestions describe the metadata they were made from.
  const basis = JSON.stringify([video.title, video.description, video.tags]);
  const [shownFor, setShownFor] = useState(basis);
  if (shownFor !== basis) { setShownFor(basis); setResults({}); }

  const tags = splitTags(draft.tags);
  const length = tagsLength(tags);
  const checks = checkTags(tags, `${draft.title}\n${draft.description}\n${transcript}`);
  const allowed = !!provider?.config.allowed;
  const working = busy !== "" && busy !== "file";
  function changeTranscript(value: string) {
    setTranscript(value);
    if (value.trim()) transcripts.set(video.videoId, value);
    else transcripts.delete(video.videoId);
  }
  function changeTimings(value: Cue[]) {
    setCues(value);
    if (value.length) timings.set(video.videoId, value);
    else timings.delete(video.videoId);
  }
  async function suggest(kind: SuggestionKind) {
    setBusy(kind); setError(""); setNotice("");
    try {
      const r = await window.desktop.suggestMetadata({ kind, original: video, instructions, transcript });
      if (!active.current) return;
      if (r.ok) setResults(all => ({ ...all, [kind]: r.value }));
      else setError(r.error.message);
    } catch { if (active.current) setError("Suggestions could not be prepared. Your draft is unchanged."); }
    finally { if (active.current) setBusy(""); }
  }
  async function choose() {
    setBusy("file"); setError("");
    try {
      const r = await window.desktop.chooseVideoTranscript();
      if (!active.current) return;
      if (!r.ok) setError(r.error.message);
      else if (r.value) {
        changeTranscript(r.value.text); changeTimings(r.value.cues); setNotice(`Added ${r.value.name}.`);
      }
    } catch { if (active.current) setError("That transcript could not be opened."); }
    finally { if (active.current) setBusy(""); }
  }
  function use(field: keyof OptimizationDraft, value: string, done: string) {
    edit(field, value);
    setNotice(`${done} Nothing was sent to YouTube.`);
  }
  const { titles, description, tags: tagIdeas } = results;
  const shares = Object.values(results).map(result => result.transcriptShare)
    .filter((share): share is number => share !== null && share < 1);
  const host = provider && new URL(provider.config.baseURL).host;
  return <section className="video-suggestions" aria-label={`Suggestions for ${video.title}`}>
    <h4>Tag check</h4>
    <p className="field-note">{tags.length} {tags.length === 1 ? "tag" : "tags"} in your draft, using {length} of
      YouTube's {MAX_TAGS_LENGTH} characters. {length > MAX_TAGS_LENGTH && <strong>Too long to publish. Remove some tags. </strong>}
      {!tags.length && "This video has no tags. "}Tags play a small role in how videos are found.</p>
    {checks.length > 0 && <ul className="suggestion-list" aria-label="Tags to check">
      {checks.map((item, i) => <li key={`${item.tag}-${i}`}>
        <div><strong>{item.tag}</strong><p>{item.reason}</p></div>
        <button type="button" className="button secondary" disabled={disabled} aria-label={`Remove tag ${item.tag} from draft`}
          onClick={() => use("tags", removeTag(draft.tags, item.tag), `Removed “${item.tag}” from your draft.`)}>Remove</button>
      </li>)}
    </ul>}
    <Chapters key={`${video.videoId}:${cues.length}`} video={video} cues={cues} description={draft.description} allowed={allowed}
      disabled={disabled || !!busy} choosing={busy === "file"} choose={() => void choose()}
      onUse={(text, done) => use("description", text, done)}/>
    <h4>Suggestions from your AI provider</h4>
    {!allowed ? <p className="field-note">To get title, description and tag suggestions, set up a provider under
      “Video suggestions” at the top of this page. You can edit everything below without one.</p> : <>
      <label>What should the suggestions focus on? (optional)
        <input value={instructions} maxLength={500} disabled={working}
          placeholder="For example: this is for first-time RV owners"
          onChange={e => setInstructions(e.target.value)}/></label>
      <details>
        <summary>Transcript {transcript.trim() ? `· ${transcript.trim().length.toLocaleString()} characters added` : "· optional, makes suggestions more accurate"}</summary>
        <label>Transcript text
          <textarea rows={5} value={transcript} maxLength={MAX_TRANSCRIPT} disabled={working}
            placeholder="Paste the transcript, or choose a file"
            onChange={e => changeTranscript(e.target.value)}/></label>
        <div className="youtube-actions">
          <button type="button" className="button secondary" disabled={!!busy} onClick={() => void choose()}>Choose SRT, VTT or text file</button>
          {transcript && <button type="button" className="button secondary" disabled={working}
            onClick={() => { changeTranscript(""); changeTimings([]); }}>Clear transcript</button>}
        </div>
        <p className="field-note">In YouTube Studio, open the video's Subtitles page to download one. It is kept only until you close the app.</p>
      </details>
      <p className="field-note">Each button sends this video's title, description and tags, up to 10 of your other titles,
        {transcript.trim() && " the transcript,"} and your note to {provider?.config.model} at {host}.</p>
      <div className="youtube-actions">
        {(["titles", "description", "tags"] as const).map(kind =>
          <button key={kind} type="button" className="button secondary" disabled={!!busy || disabled}
            onClick={() => void suggest(kind)}>{busy === kind ? "Working…" : LABELS[kind]}</button>)}
        {working && <>
          <button type="button" className="button secondary" onClick={() => void window.desktop.cancelSuggestions()}>Cancel</button>
          <span role="status">A local model can take a few minutes.</span>
        </>}
      </div>
    </>}
    {error && <p className="alert" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {shares.length > 0 && <p className="field-note">The transcript was too long to send whole. Passages from across the video were used,
      about {Math.max(1, Math.round(Math.min(...shares) * 100))}% of it. Raise “Characters per request” in the provider settings to send more.</p>}
    {titles?.kind === "titles" && <div role="group" aria-label="Title suggestions">
      <h4>Titles to consider</h4>
      <p className="field-note">Current: {video.title}</p>
      <ul className="suggestion-list">{titles.titles.map((item, i) => <TitleOption key={item.title} index={i + 1}
        item={item} current={draft.title} disabled={disabled}
        onUse={title => use("title", title, "Title added to your draft.")}/>)}</ul>
    </div>}
    {description?.kind === "description" && <div role="group" aria-label="Description suggestion">
      <h4>Description draft</h4>
      <p className="suggestion-text">{description.text}</p>
      {description.removed > 0 && <p className="field-note">Left out {description.removed} {description.removed === 1 ? "sentence" : "sentences"} with
        links, times or promotions that are not in your material.</p>}
      <NumberCheck values={description.check}/>
      <div className="youtube-actions">
        {(draft.description.trim() ? ["above", "below"] as const : ["above"] as const).map(where =>
          <button key={where} type="button" className="button secondary"
            disabled={disabled || draft.description.includes(description.text)}
            onClick={() => use("description", addToDescription(draft.description, description.text, where), "Description draft updated.")}>
            {draft.description.trim() ? `Add ${where} my current description` : "Use as my description"}</button>)}
      </div>
      {draft.description.trim() && <p className="field-note">Your current text, links and disclosures stay in place.
        If a disclosure must come first, add the draft below it.</p>}
    </div>}
    {tagIdeas?.kind === "tags" && <div role="group" aria-label="Tag suggestions">
      <h4>Tag changes to consider</h4>
      {!tagIdeas.add.length && !tagIdeas.remove.length && <p role="status">No tag changes were suggested.</p>}
      <ul className="suggestion-list">
        {tagIdeas.add.map(item => <li key={`add-${item.tag}`}>
          <div><strong>Add: {item.tag}</strong><p>{item.reason}</p></div>
          <button type="button" className="button secondary" aria-label={`Add suggested tag ${item.tag}`}
            disabled={disabled || appendSuggestedTag(draft.tags, item.tag) === draft.tags || tagsLength([...tags, item.tag]) > MAX_TAGS_LENGTH}
            onClick={() => use("tags", appendSuggestedTag(draft.tags, item.tag), `Added “${item.tag}” to your draft.`)}>Add</button>
        </li>)}
        {tagIdeas.remove.map(item => <li key={`remove-${item.tag}`}>
          <div><strong>Remove: {item.tag}</strong><p>{item.reason}</p></div>
          <button type="button" className="button secondary" aria-label={`Remove suggested tag ${item.tag}`}
            disabled={disabled || !tags.includes(item.tag)}
            onClick={() => use("tags", removeTag(draft.tags, item.tag), `Removed “${item.tag}” from your draft.`)}>Remove</button>
        </li>)}
      </ul>
    </div>}
  </section>;
}

function NumberCheck({ values }: { values: string[] }) {
  return values.length ? <p className="field-note"><strong>Check before using:</strong> {values.join(", ")} {values.length === 1 ? "is" : "are"} not
    in your title, description, tags, note or transcript.</p> : null;
}

function TitleOption({ item, index, current, disabled, onUse }: {
  item: Extract<Suggestions, { kind: "titles" }>["titles"][number];
  index: number;
  current: string;
  disabled: boolean;
  onUse: (title: string) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const ready = !!title.trim() && !/[<>]/.test(title);
  return <li>
    <div>
      <label>Title option {index}
        <input value={title} maxLength={100} onChange={e => setTitle(e.target.value)}/></label>
      <p>{title.length}/100 characters · {IMPROVES[item.improves]}: {item.reason}</p>
      <NumberCheck values={item.check}/>
    </div>
    <button type="button" className="button secondary" disabled={disabled || !ready || title.trim() === current.trim()}
      aria-label={`Use title option ${index}`} onClick={() => onUse(title.trim())}>Use</button>
  </li>;
}
