import { useState } from "react";
import { descriptionRules, missingSections, type DescriptionRules, type OptimizationResult } from "../shared/optimization";
import { checkTags, REVIEW_DEPTHS, type ChannelReview as Review, type MetadataChange } from "../shared/suggestions";
import { ChangeResultView } from "./Evidence";

type Flag = { field: "description" | "tags"; text: string };
/** Facts about the saved metadata. Not a score, and not a prediction. */
function flags(video: OptimizationResult, rules: DescriptionRules): Flag[] {
  const found: Flag[] = [];
  const length = video.description.trim().length;
  if (!length) found.push({ field: "description", text: "No description" });
  else if (length < rules.minLength) found.push({ field: "description", text: `Short description (${length} characters)` });
  const absent = length ? missingSections(video.description, rules) : [];
  if (absent.length) found.push({ field: "description", text: `Missing: ${absent.join(", ")}` });
  if (!video.tags.length) found.push({ field: "tags", text: "No tags" });
  const checks = checkTags(video.tags, `${video.title}\n${video.description}`);
  const duplicates = checks.filter(check => check.issue === "duplicate").length;
  const unmentioned = checks.length - duplicates;
  if (duplicates) found.push({ field: "tags", text: `${duplicates} duplicate ${duplicates === 1 ? "tag" : "tags"}` });
  if (unmentioned) found.push({ field: "tags", text: `${unmentioned} ${unmentioned === 1 ? "tag" : "tags"} not mentioned in the title or description` });
  return found;
}

/** Checks many uploads at once. Reading only; each video is still edited on its own. */
export function ChannelReview({ connected, rules, onRules, onOpen }: {
  connected: boolean;
  rules: DescriptionRules;
  onRules: (rules: DescriptionRules) => void;
  onOpen: (video: OptimizationResult) => Promise<void>;
}) {
  const [depth, setDepth] = useState<(typeof REVIEW_DEPTHS)[number]>(50);
  const [review, setReview] = useState<Review | null>(null);
  const [show, setShow] = useState<"all" | Flag["field"]>("all");
  const [limit, setLimit] = useState(25);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sections, setSections] = useState<string | null>(null);
  const [minimum, setMinimum] = useState<number | null>(null);
  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setError(""); setNotice("");
    try { await work(); } catch { setError("That did not finish. Nothing on YouTube was changed."); }
    finally { setBusy(""); }
  }
  const check = () => run("review", async () => {
    const r = await window.desktop.reviewChannelMetadata({ videos: depth });
    if (r.ok) { setReview(r.value); setLimit(25); } else setError(r.error.message);
  });
  const saveRules = () => run("rules", async () => {
    const parsed = descriptionRules.safeParse({
      minLength: minimum ?? rules.minLength,
      sections: (sections ?? rules.sections.join("\n")).split("\n").map(line => line.trim()).filter(Boolean),
    });
    if (!parsed.success) { setError("Use up to 12 lines of 100 characters, and a length from 0 to 1,000."); return; }
    const r = await window.desktop.saveDescriptionRules(parsed.data);
    if (!r.ok) { setError(r.error.message); return; }
    onRules(r.value); setSections(null); setMinimum(null); setNotice("Description rules saved.");
  });
  const flagged = (review?.videos ?? []).map(video => ({ video, found: flags(video, rules) }))
    .filter(({ found }) => found.some(flag => show === "all" || flag.field === show));
  return <details className="channel-review">
    <summary>Check more of your channel</summary>
    <p className="field-note">Finds empty or short descriptions, sections you expect, and tags to look at.
      It reads your synced uploads and changes nothing.</p>
    <div className="review-rules">
      <label>Shortest description you accept (characters)
        <input type="number" min={0} max={1000} value={minimum ?? rules.minLength}
          onChange={e => setMinimum(Number(e.target.value))}/></label>
      <label>Text every description should include (one per line, optional)
        <textarea rows={3} value={sections ?? rules.sections.join("\n")} placeholder={"Gear links\nAffiliate disclosure"}
          onChange={e => setSections(e.target.value)}/></label>
      <button type="button" className="button secondary" disabled={!!busy || (sections === null && minimum === null)}
        onClick={() => void saveRules()}>Save description rules</button>
    </div>
    <div className="youtube-actions">
      <label>Uploads to check <select value={depth} onChange={e => setDepth(REVIEW_DEPTHS.find(n => n === Number(e.target.value)) ?? 50)}>
        {REVIEW_DEPTHS.map(n => <option key={n} value={n}>First {n}</option>)}</select></label>
      <button type="button" className="button primary" disabled={!!busy || !connected} onClick={() => void check()}>
        {busy === "review" ? "Checking…" : "Check uploads"}</button>
      {review && <label>Show <select value={show} onChange={e => setShow(e.target.value as typeof show)}>
        <option value="all">All flags</option><option value="description">Descriptions</option><option value="tags">Tags</option>
      </select></label>}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {review && <>
      <p role="status">To look at: {flagged.length} of {review.videos.length} checked. Synced uploads: {review.total}.
        {review.unavailable > 0 && ` YouTube did not return ${review.unavailable}; they may be deleted.`}</p>
      <ul className="suggestion-list" aria-label="Videos to look at">
        {flagged.slice(0, limit).map(({ video, found }) => <li key={video.videoId}>
          <div><strong>{video.title}</strong><p>{found.map(flag => flag.text).join(" · ")}</p></div>
          <button type="button" className="button secondary" disabled={!!busy} aria-label={`Open ${video.title} in the editor`}
            onClick={() => void run("open", () => onOpen(video))}>Open</button>
        </li>)}
      </ul>
      {flagged.length > limit && <button type="button" className="button secondary"
        onClick={() => setLimit(limit + 25)}>Show 25 more</button>}
    </>}
  </details>;
}

/** What Creator Desk has changed on YouTube, from the local audit record. */
export function ChangeHistory({ revision }: { revision: number }) {
  const [loaded, setLoaded] = useState<{ revision: number; changes: MetadataChange[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const load = () => void window.desktop.listMetadataChanges().then(r => {
    if (r.ok) setLoaded({ revision, changes: r.value });
    else setError(r.error.message);
  }).catch(() => setError("The change history could not be read."));
  return <details className="channel-review" onToggle={e => {
    const now = e.currentTarget.open;
    if (now === open) return;
    setOpen(now);
    if (now && loaded?.revision !== revision) load();
  }}>
    <summary>Changes made from Creator Desk, and what happened next</summary>
    {open && loaded && loaded.revision !== revision &&
      <button type="button" className="button secondary" onClick={load}>Show the latest change</button>}
    {error && <p className="alert" role="alert">{error}</p>}
    {loaded && !loaded.changes.length && <p>No confirmed changes for this channel yet.</p>}
    <ul className="change-history">{loaded?.changes.map(change => <li key={change.id}>
      <p className="field-note">{new Date(change.at).toLocaleString()} · {change.videoId}</p>
      {change.fields.map(({ field, before, after }) => <dl key={field}>
        <dt>{field[0]!.toUpperCase() + field.slice(1)} before</dt><dd>{before || "(empty)"}</dd>
        <dt>After</dt><dd>{after || "(empty)"}</dd>
      </dl>)}
      <ChangeResultView result={change.result}/>
    </li>)}</ul>
  </details>;
}
