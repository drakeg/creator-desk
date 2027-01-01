import { useEffect, useState } from "react";
import type { Result } from "../shared/contracts";
import {
  AGE_WINDOW, BREAKOUT_RATIO, COMPETITOR_VIDEOS, MAX_COMPETITORS, MIN_BASELINE_VIDEOS,
  rankCompetitorVideos, videoLength,
  type CompetitorCheckState, type CompetitorList, type CompetitorRecord, type VideoLength,
} from "../shared/competitors";
import { CompetitorChanges, CompetitorSchedule, rateText } from "./CompetitorChanges";
import { useIdeaCapture } from "./IdeaEditor";

const PAGE = 24;
const number = (value: number | null) => value === null ? "Unavailable" : value.toLocaleString();
export function Competitors() {
  const [list, setList] = useState<CompetitorList | null>(null);
  const [channel, setChannel] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [only, setOnly] = useState("all");
  const [length, setLength] = useState<VideoLength | "all">("all");
  const [breakouts, setBreakouts] = useState(false);
  const [order, setOrder] = useState<"typical" | "speed">("typical");
  const [checks, setChecks] = useState<CompetitorCheckState | null>(null);
  const [shown, setShown] = useState(PAGE);
  const capture = useIdeaCapture();
  useEffect(() => {
    let active = true;
    void window.desktop.listCompetitors().then((result) => {
      if (!active) return;
      if (result.ok) setList(result.value);
      else setError(result.error.message);
    }).catch(() => { if (active) setError("Your watchlist could not be loaded."); });
    return () => { active = false; };
  }, []);
  // Shows what a scheduled check saved. Reading this never contacts YouTube.
  useEffect(() => {
    let active = true;
    async function poll() {
      const status = await window.desktop.getCompetitorChecks();
      if (!active || !status.ok) return;
      setChecks(status.value);
      if (!status.value.hours) return;
      const saved = await window.desktop.listCompetitors();
      if (active && saved.ok) setList(saved.value);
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
        // A failed check may still have used one of today's checks.
        const current = await window.desktop.listCompetitors();
        if (current.ok) setList(current.value);
      }
      return result.ok;
    } catch {
      setError("YouTube could not be reached. Your saved watchlist is unchanged.");
      return false;
    } finally { setBusy(""); }
  }
  const refresh = (record: CompetitorRecord) => run(`Checking ${record.title}…`,
    () => window.desktop.refreshCompetitor({ channelId: record.channelId }), setList);
  async function refreshAll() {
    let updated = 0;
    for (const record of list?.channels ?? []) {
      if (!await refresh(record)) return;
      updated++;
    }
    setMessage(`${updated} ${updated === 1 ? "channel" : "channels"} updated.`);
  }
  function remove(record: CompetitorRecord) {
    if (!window.confirm(`Stop watching ${record.title}? Saved ideas are kept.`)) return;
    void run("Removing…", () => window.desktop.removeCompetitor({ channelId: record.channelId }), (value) => {
      setList(value); setOnly("all"); setMessage(`${record.title} removed.`);
    });
  }
  const channels = list?.channels ?? [];
  const ranked = rankCompetitorVideos(channels).filter(({ channel: owner, video, comparison }) =>
    (only === "all" || owner.channelId === only) &&
    (length === "all" || videoLength(video) === length) &&
    (!breakouts || (comparison.ok && comparison.ratio >= BREAKOUT_RATIO)));
  const rates = list?.rates ?? {};
  // A stable sort keeps the usual order among videos without a measured speed.
  if (order === "speed") ranked.sort((a, b) =>
    (rates[b.video.id]?.perHour ?? -1) - (rates[a.video.id]?.perHour ?? -1));
  return (
    <section className="research-content" aria-label="Competitor watchlist">
      <div className="studio-intro">
        <h2>See what is breaking out nearby</h2>
        <p>Watch up to {MAX_COMPETITORS} public channels and spot uploads that beat that channel's
          own typical views.</p>
      </div>
      <form className="research-search" onSubmit={(e) => {
        e.preventDefault();
        void run("Adding channel…", () => window.desktop.addCompetitor({ channel }), (value) => {
          setList(value); setChannel(""); setMessage("Channel added.");
        });
      }}>
        <label htmlFor="competitor-channel">Add a channel</label>
        <div className="youtube-actions">
          <input id="competitor-channel" required maxLength={300} value={channel} disabled={!!busy}
            placeholder="@handle, channel link or channel ID"
            onChange={(e) => setChannel(e.target.value)} />
          <button className="button primary" disabled={!!busy || !channel.trim()}>Watch channel</button>
          {channels.length > 1 && <button type="button" className="button secondary" disabled={!!busy}
            onClick={() => void refreshAll()}>Update all</button>}
        </div>
      </form>
      {list && <p className="field-note">Needs a connected YouTube channel. {list.checksRemainingToday} channel
        checks left today.</p>}
      {checks && channels.length > 0 && <CompetitorSchedule checks={checks} channels={channels.length} disabled={!!busy}
        onChange={(hours) => void run("Saving…", () => window.desktop.setCompetitorChecks({ hours }), setChecks)} />}
      {busy && <p role="status">{busy}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {capture.editor}
      {list && !channels.length && <p>No channels yet. Add one above to compare its recent uploads.</p>}
      <div className="research-results">
        {channels.map((record) => <article className="change-card research-result"
          key={record.channelId} aria-label={`Watched channel ${record.title}`}>
          <h3>{record.title}</h3>
          {record.snapshot
            ? <p>{number(record.snapshot.subscribers)} subscribers · {record.snapshot.videos.length} recent
              uploads<br /><small>Checked {new Date(record.snapshot.fetchedAt).toLocaleString()}</small></p>
            : <p>No current data. Saved results are cleared after 30 days, so update to compare again.</p>}
          <div className="change-toolbar">
            <button type="button" className="button secondary" disabled={!!busy}
              aria-label={`Update ${record.title}`} onClick={() => void refresh(record)}>Update</button>
            <button type="button" className="text-button" aria-label={`Open ${record.title} on YouTube`}
              onClick={() => void run("Opening…", () => window.desktop.openCompetitorChannel({
                channelId: record.channelId }), () => {})}>Open</button>
            <button type="button" className="text-button" disabled={!!busy}
              aria-label={`Remove ${record.title}`} onClick={() => remove(record)}>Remove</button>
          </div>
        </article>)}
      </div>
      {list && channels.length > 0 && <CompetitorChanges events={list.events} channels={channels} disabled={!!busy}
        onSeen={() => void run("Saving…", () => window.desktop.markCompetitorEventsSeen(), setList)}
        onOpen={(videoId) => void run("Opening…", () => window.desktop.openResearchVideo({ videoId }), () => {})} />}
      {channels.some((record) => record.snapshot) && <>
        <h2 className="desk-heading">Recent uploads</h2>
        <div className="desk-filters">
          <label>Channel
            <select value={only} onChange={(e) => { setOnly(e.target.value); setShown(PAGE); }}>
              <option value="all">All channels</option>
              {channels.map((record) =>
                <option key={record.channelId} value={record.channelId}>{record.title}</option>)}
            </select></label>
          <label>Length
            <select value={length} onChange={(e) => { setLength(e.target.value as typeof length); setShown(PAGE); }}>
              <option value="all">Any length</option>
              <option value="long">Over 3 minutes</option>
              <option value="short">3 minutes or less</option>
            </select></label>
          <label>Order
            <select value={order} onChange={(e) => { setOrder(e.target.value as typeof order); setShown(PAGE); }}>
              <option value="typical">Most above typical</option>
              <option value="speed">Most views per hour</option>
            </select></label>
          <label className="desk-check"><input type="checkbox" checked={breakouts}
            onChange={(e) => { setBreakouts(e.target.checked); setShown(PAGE); }} />
            <span>Only {BREAKOUT_RATIO}× or more</span></label>
        </div>
        <details className="field-note">
          <summary>How the comparison works</summary>
          <p>Each video's total views are divided by the median of the same channel's other uploads of
            similar length and age (from one third to {AGE_WINDOW} times as old), using its latest {
              COMPETITOR_VIDEOS} uploads. At least {MIN_BASELINE_VIDEOS} comparable uploads are needed.
            Views per hour is measured between two checks at least 30 minutes apart, so a new channel has
            none until its second check. Views are totals at the time checked. They do not show watch time, revenue, search demand
            or why a video did well.</p>
        </details>
        {!ranked.length && <p role="status">No uploads match these filters.</p>}
        <div className="research-results">
          {ranked.slice(0, shown).map(({ channel: owner, video, comparison, checkedAt }) =>
            <article className="change-card research-result" key={video.id} aria-label={video.title}>
              <h3>{video.title}</h3>
              <p>{comparison.ok
                ? <><strong className={comparison.ratio >= BREAKOUT_RATIO ? "breakout" : ""}>
                  {comparison.ratio.toFixed(1)}× typical</strong> · median {
                    Math.round(comparison.baseline).toLocaleString()} across {comparison.peers} uploads</>
                : <>No comparison: {comparison.reason}</>}</p>
              <p>{owner.title} · {number(video.views)} views · published {
                new Date(video.publishedAt).toLocaleDateString()}
                {rates[video.id] && <><br />{rateText(rates[video.id]!)}</>}</p>
              <div className="change-toolbar">
                {capture.button({
                  videoId: video.id, title: video.title, channelTitle: owner.title,
                  publishedAt: video.publishedAt, checkedAt,
                })}
                <button type="button" className="text-button" aria-label={`Open ${video.title} on YouTube`}
                  onClick={() => void run("Opening…", () =>
                    window.desktop.openResearchVideo({ videoId: video.id }), () => {})}>Open</button>
              </div>
            </article>)}
        </div>
        {ranked.length > shown && <button type="button" className="button secondary"
          onClick={() => setShown((count) => count + PAGE)}>Show more</button>}
      </>}
    </section>
  );
}
