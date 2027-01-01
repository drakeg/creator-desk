import { useEffect, useState } from "react";
import type { Result } from "../shared/contracts";
import {
  KEYWORD_HOURS, KEYWORD_RESULTS, KEYWORD_TOP, keywordMeasures, MAX_KEYWORDS, rankMove, rankText, REGIONS,
  type KeywordCheckState, type KeywordIdeas, type KeywordList, type KeywordRecord, type KeywordSource,
} from "../shared/keywords";
import { SEARCHES_PER_DAY, SEARCH_RESERVE } from "../shared/research";
import { useIdeaCapture } from "./IdeaEditor";

const IDEA_PAGE = 10;
type Region = KeywordRecord["region"];
const country = (code: string) => new Intl.DisplayNames(undefined, { type: "region" }).of(code) ?? code;
const whole = (value: number | null) => value === null ? "Unavailable" : Math.round(value).toLocaleString();
const daily = (value: number | null) => value === null ? "Unavailable" : value < 10 ? value.toFixed(1) : whole(value);
const SOURCES: Record<KeywordSource, string> = {
  search: "Searches that found you", comments: "Viewer comments", competitors: "Watched channels",
};

function Schedule({ checks, tracked, disabled, onChange }: {
  checks: KeywordCheckState; tracked: number; disabled: boolean; onChange: (hours: KeywordCheckState["hours"]) => void;
}) {
  const label = (hours: number) => hours === 24 ? "Every day" : hours === 168 ? "Every week" : `Every ${hours / 24} days`;
  return <div className="comment-checks">
    <div className="youtube-actions">
      <label htmlFor="keyword-checks">Check tracked keywords</label>
      <select id="keyword-checks" value={checks.hours ?? ""} disabled={disabled}
        onChange={e => onChange(KEYWORD_HOURS.find(n => n === Number(e.target.value)) ?? null)}>
        <option value="">Only when I check</option>
        {KEYWORD_HOURS.map(n => <option value={n} key={n}>{label(n)} while the app is open</option>)}
      </select>
      {checks.hours && checks.paused && <button type="button" className="button secondary" disabled={disabled}
        onClick={() => onChange(checks.hours)}>Resume checks</button>}
    </div>
    {checks.hours && <p className="field-note" role="status">
      {checks.checking ? "Checking now…" : checks.paused ? "Checks are paused." : !tracked ? "No keyword is tracked." :
        checks.nextAt ? `Next check around ${new Date(checks.nextAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`
          : "Waiting for tomorrow's allowance."}
      {" "}Checks run only while Creator Desk is open with this channel selected, and always leave you {SEARCH_RESERVE} searches a day.
      A desktop notification tells you when a rank moves a lot.
    </p>}
    {checks.error && <p className="alert" role="alert">The last check did not finish. {checks.error}</p>}
  </div>;
}

function Keyword({ record, subscribers, disabled, onCheck, onTrack, onRemove, onOpen, onIdea }: {
  record: KeywordRecord; subscribers: number | null; disabled: boolean;
  onCheck: () => void; onTrack: (tracked: boolean) => void; onRemove: () => void;
  onOpen: (id: string) => void; onIdea: (notes: string) => void;
}) {
  const { keyword, region, points, snapshot } = record;
  const latest = points.at(-1);
  const move = rankMove(points);
  const measures = keywordMeasures(record, subscribers);
  return <article className="change-card research-result" aria-label={`Keyword ${keyword}`}>
    <div className="change-card-heading"><h3>{keyword}</h3><span>{country(region)}</span></div>
    {latest ? <p><strong>{latest.position === null ? `Your videos are ${rankText(null, latest.results)}` : `You rank ${rankText(latest.position)}`}</strong>
      {move && <> · was {rankText(move.from, points.at(-2)!.results)}</>}
      {snapshot?.best && <><br />{snapshot.best.title}</>}
      <br /><small>Checked {new Date(latest.at).toLocaleString()}</small></p>
      : <p>No current data. Results are cleared after 30 days, so check again.</p>}
    {measures && <dl className="keyword-measures">
      <div><dt>Views a day, typical result</dt><dd>{daily(measures.viewsPerDay)}</dd></div>
      <div><dt>Published in the last year</dt><dd>{measures.recent} of {measures.videos}</dd></div>
      <div><dt>Titles that say it</dt><dd>{measures.inTitle} of {measures.videos}</dd></div>
      <div><dt>Subscribers, typical channel</dt><dd>{whole(measures.subscribers)}</dd></div>
      <div><dt>On channels up to twice your size</dt><dd>{measures.similarSize
        ? `${measures.similarSize.count} of ${measures.similarSize.of}` : "Unavailable"}</dd></div>
    </dl>}
    {snapshot && snapshot.top.length > 0 && <details>
      <summary>Who ranks now</summary>
      <div className="table-scroll"><table className="analytics-table">
        <thead><tr><th scope="col">#</th><th scope="col">Video</th><th scope="col">Views</th><th scope="col">Subscribers</th></tr></thead>
        <tbody>{snapshot.top.map((video, i) => <tr key={video.id}>
          <td>{i + 1}</td>
          <td><button type="button" className="text-button" onClick={() => onOpen(video.id)}>{video.title}</button>
            <br /><small>{video.own ? "Your video" : video.channelTitle} · {new Date(video.publishedAt).toLocaleDateString()}</small></td>
          <td>{whole(video.views)}</td><td>{whole(video.subscribers)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {points.length > 1 && <details>
      <summary>Rank history</summary>
      <ul className="rank-history">{[...points].reverse().map(point => <li key={point.at}>
        <span>{new Date(point.at).toLocaleDateString()}</span> {rankText(point.position, point.results)}</li>)}</ul>
    </details>}
    <div className="change-toolbar">
      <button type="button" className="button secondary" disabled={disabled} aria-label={`Check ${keyword}`} onClick={onCheck}>Check again</button>
      <button type="button" className="button secondary" disabled={disabled} aria-label={`Save an idea from ${keyword}`}
        onClick={() => onIdea(`Keyword: “${keyword}” (${country(region)}).${latest
          ? ` My videos: ${rankText(latest.position, latest.results)} on ${new Date(latest.at).toLocaleDateString()}.` : ""}`)}>Save an idea</button>
      <label className="desk-check"><input type="checkbox" checked={record.tracked} disabled={disabled}
        onChange={e => onTrack(e.target.checked)} /> <span>Track</span></label>
      <button type="button" className="text-button" disabled={disabled} aria-label={`Remove ${keyword}`} onClick={onRemove}>Remove</button>
    </div>
  </article>;
}

/** Keyword ideas from saved data, and where the channel ranks for the ones worth following. */
export function Keywords() {
  const [list, setList] = useState<KeywordList | null>(null);
  const [ideas, setIdeas] = useState<KeywordIdeas | null>(null);
  const [checks, setChecks] = useState<KeywordCheckState | null>(null);
  const [subscribers, setSubscribers] = useState<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [region, setRegion] = useState<Region>("US");
  const [source, setSource] = useState<KeywordSource | "all">("all");
  const [uncovered, setUncovered] = useState(false);
  const [shown, setShown] = useState(IDEA_PAGE);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const capture = useIdeaCapture();
  useEffect(() => {
    let active = true;
    void Promise.all([window.desktop.getKeywordIdeas(), window.desktop.getYouTube(), window.desktop.listKeywords()])
      .then(([found, youtube, saved]) => {
        if (!active) return;
        if (found.ok) setIdeas(found.value); else setError(found.error.message);
        if (youtube.ok) { setSubscribers(youtube.value.snapshot?.subscribers ?? null); setConnected(youtube.value.connected); }
        // The country used last is the likeliest one again.
        if (saved.ok) setRegion([...saved.value.keywords].sort((a, b) => b.addedAt.localeCompare(a.addedAt))[0]?.region ?? "US");
      }).catch(() => { if (active) setError("Saved keywords could not be loaded."); });
    return () => { active = false; };
  }, []);
  // Shows what a scheduled check saved. Reading this never contacts YouTube.
  useEffect(() => {
    let active = true;
    async function poll() {
      const [status, saved] = await Promise.all([window.desktop.getKeywordChecks(), window.desktop.listKeywords()]);
      if (!active) return;
      if (status.ok) setChecks(status.value);
      if (saved.ok) setList(saved.value); else setError(saved.error.message);
    }
    const update = () => void poll().catch(() => {});
    update();
    const timer = setInterval(update, 15_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  async function run<T>(label: string, operation: () => Promise<Result<T>>, done: (value: T) => void) {
    setBusy(label); setError(""); setMessage("");
    try {
      const result = await operation();
      if (result.ok) done(result.value);
      else {
        setError(result.error.message);
        // A failed search may still have used one of today's searches.
        const current = await window.desktop.listKeywords();
        if (current.ok) setList(current.value);
      }
    } catch {
      setError("That did not finish. Your saved keywords are unchanged.");
    } finally { setBusy(""); }
  }
  const check = (text: string) => run(`Searching for ${text.trim()}…`,
    () => window.desktop.checkKeyword({ keyword: text, region }), value => {
      setList(value); setKeyword(""); setMessage("Checked and saved.");
      void window.desktop.getKeywordIdeas().then(found => { if (found.ok) setIdeas(found.value); }).catch(() => {});
    });
  const open = (videoId: string) => void run("Opening…", () => window.desktop.openResearchVideo({ videoId }), () => {});
  const saved = list?.keywords ?? [];
  const matching = (ideas?.ideas ?? []).filter(idea => (source === "all" || idea.reasons.some(reason => reason.source === source)) &&
    (!uncovered || !idea.covered));
  const cannotSearch = !!busy || !connected || list?.searchesRemainingToday === 0;
  return <section className="research-content" aria-label="Keywords">
    <div className="studio-intro">
      <h2>Find keywords and watch your rank</h2>
      <p>See who ranks for a phrase, how big they are, and where your own videos come up.</p>
    </div>
    <form className="research-search" onSubmit={e => { e.preventDefault(); void check(keyword); }}>
      <label htmlFor="keyword-text">Check a keyword</label>
      <div className="youtube-actions">
        <input id="keyword-text" required minLength={2} maxLength={100} value={keyword} disabled={!!busy}
          placeholder="e.g. fifth wheel solar install" onChange={e => setKeyword(e.target.value)} />
        <select aria-label="Country" className="keyword-region" value={region} disabled={!!busy}
          onChange={e => setRegion(REGIONS.find(code => code === e.target.value) ?? "US")}>
          {REGIONS.map(code => <option value={code} key={code}>{country(code)}</option>)}</select>
        <button className="button primary" disabled={cannotSearch || keyword.trim().length < 2}>Check keyword</button>
      </div>
    </form>
    {list && <p className="field-note">{connected ? "" : "Connect YouTube in Settings to check keywords. "}Each check uses
      one of {SEARCHES_PER_DAY} daily searches, shared with topic research. {list.searchesRemainingToday} left today.</p>}
    {checks && saved.length > 0 && <Schedule checks={checks} tracked={saved.filter(record => record.tracked).length} disabled={!!busy}
      onChange={hours => void run("Saving…", () => window.desktop.setKeywordChecks({ hours }), setChecks)} />}
    {busy && <p role="status">{busy}</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {capture.editor}
    <h2 className="desk-heading">Your keywords{saved.length > 0 && ` · ${saved.length} of ${MAX_KEYWORDS}`}</h2>
    {list && !saved.length && <p>None yet. Check a phrase above, or pick an idea below.</p>}
    <div className="research-results">
      {saved.map(record => <Keyword key={record.id} record={record} subscribers={subscribers} disabled={!!busy}
        onOpen={open} onIdea={capture.start}
        onCheck={() => void run(`Searching for ${record.keyword}…`, () => window.desktop.recheckKeyword({ id: record.id }), setList)}
        onTrack={tracked => void run("Saving…", () => window.desktop.trackKeyword({ id: record.id, tracked }), setList)}
        onRemove={() => {
          if (window.confirm(`Remove “${record.keyword}” and its rank history?`))
            void run("Removing…", () => window.desktop.removeKeyword({ id: record.id }), setList);
        }} />)}
    </div>
    {saved.length > 0 && <p className="field-note">Counts describe the first {KEYWORD_TOP} results and are not combined into a score.
      Views a day is a video's total views divided by its age, from everywhere on YouTube. YouTube does not share search volume.
      Ranks cover the first {KEYWORD_RESULTS} results YouTube gives this app, so a signed-in viewer can see a different order.
      Kept for 30 days.</p>}
    <section aria-label="Keyword ideas">
      <h2 className="desk-heading">Ideas from your saved data</h2>
      {ideas && !ideas.audit && <p className="field-note">Refresh <strong>Dashboard → Channel audit</strong> to add the searches that already bring you viewers.</p>}
      {ideas && !ideas.ideas.length ? <p>Nothing found yet. Ideas come from your channel audit, comments and watched channels.</p> : ideas && <>
        <div className="desk-filters">
          <label>Found in
            <select value={source} onChange={e => { setSource(e.target.value as typeof source); setShown(IDEA_PAGE); }}>
              <option value="all">Everything ({ideas.ideas.length})</option>
              {(Object.keys(SOURCES) as KeywordSource[]).map(value => <option value={value} key={value}>{SOURCES[value]} ({
                ideas.ideas.filter(idea => idea.reasons.some(reason => reason.source === value)).length})</option>)}
            </select></label>
          <label className="desk-check"><input type="checkbox" checked={uncovered}
            onChange={e => { setUncovered(e.target.checked); setShown(IDEA_PAGE); }} /> <span>Only ones none of my titles say</span></label>
        </div>
        {!matching.length && <p role="status">No ideas match.</p>}
        <ul className="suggestion-list" aria-label="Keyword ideas list">
          {matching.slice(0, shown).map(idea => <li key={idea.keyword}>
            <div><strong>{idea.keyword}</strong>
              {idea.reasons.map(reason => <p key={reason.source}>{reason.text}</p>)}
              <p>{idea.covered ? `In your title “${idea.covered}”` : "None of your synced titles say it"}</p></div>
            <div className="youtube-actions">
              <button type="button" className="button secondary" disabled={cannotSearch} aria-label={`Check idea ${idea.keyword}`}
                onClick={() => void check(idea.keyword)}>Check</button>
              <button type="button" className="button secondary" aria-label={`Save an idea about ${idea.keyword}`}
                onClick={() => capture.start(`Keyword: “${idea.keyword}”.\n${idea.reasons.map(reason => `- ${reason.text}`).join("\n")}`)}>
                Save an idea</button>
            </div>
          </li>)}
        </ul>
        {matching.length > shown && <button type="button" className="button secondary"
          onClick={() => setShown(count => count + IDEA_PAGE)}>Show more ({matching.length - shown} left)</button>}
        {ideas.audit && <p className="field-note">Search terms are from {ideas.audit.startDate} through {ideas.audit.endDate}. They count views
          of your videos, not how often people search.</p>}
      </>}
    </section>
  </section>;
}
