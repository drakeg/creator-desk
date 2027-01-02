import { useEffect, useState } from "react";
import {
  auditVideos, AUDIT_TERMS, MIN_RATE_PEERS, MIN_RATE_VIEWS, sourceLabel, sourceShares, termsWithoutTitle,
  type AuditRecord, type AuditTotals, type AuditVideo,
} from "../shared/channel-audit";
import { retentionFreshness } from "../shared/retention-freshness";
import { retentionPreset } from "../shared/retention-range";
import type { ChannelHistory, YouTubeState } from "../shared/youtube";

const PAGE = 20;
const whole = (value: number) => Math.round(value).toLocaleString();
const signed = (value: number) => `${value > 0 ? "+" : ""}${whole(value)}`;
const percent = (value: number | null) => value === null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
type Order = "gained" | "rate" | "views" | "lost";
const ORDERS: Record<Order, { label: string; value: (video: AuditVideo) => number }> = {
  gained: { label: "Subscribers gained", value: video => video.gained },
  rate: { label: "Subscribers per 1,000 views", value: video => video.perThousand ?? -1 },
  views: { label: "Views", value: video => video.views },
  lost: { label: "Subscribers lost", value: video => video.lost },
};
function Totals({ now, before }: { now: AuditTotals; before: AuditTotals | null }) {
  const cells: [string, number, number | null][] = [
    ["Views", now.views, before && before.views],
    ["Watch hours", now.minutes / 60, before && before.minutes / 60],
    ["Subscribers gained", now.gained, before && before.gained],
    ["Subscribers lost", now.lost, before && before.lost],
    ["Net subscribers", now.gained - now.lost, before && before.gained - before.lost],
  ];
  return <div className="change-summary">{cells.map(([label, value, earlier]) => <p key={label}>
    <strong>{label.startsWith("Net") ? signed(value) : whole(value)}</strong>{label}
    <br /><small>{earlier === null ? "Before: not reported" : `Before: ${label.startsWith("Net") ? signed(earlier) : whole(earlier)}`}</small>
  </p>)}</div>;
}
/** Where growth comes from: YouTube's own figures for a date range, beside the period before it. */
export function ChannelAudit({ history, connection, openSettings, openKeywords }: {
  history: ChannelHistory | null; connection: YouTubeState | null; openSettings: () => void; openKeywords: () => void;
}) {
  const channelId = connection?.snapshot?.id ?? history?.channelId ?? "";
  const recent = history ? retentionPreset(history.startDate, history.endDate, 28) : null;
  const [startDate, setStartDate] = useState(recent?.startDate ?? "");
  const [endDate, setEndDate] = useState(recent?.endDate ?? "");
  const [record, setRecord] = useState<AuditRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [order, setOrder] = useState<Order>("gained");
  const [shown, setShown] = useState(PAGE);
  const valid = !!channelId && !!startDate && !!endDate && startDate <= endDate &&
    endDate <= new Date().toISOString().slice(0, 10);
  useEffect(() => {
    let active = true;
    setRecord(null); setError(""); setShown(PAGE);
    if (!valid) return;
    setLoading(true);
    void window.desktop.getAudit({ channelId, startDate, endDate }).then(result => {
      if (!active) return;
      if (result.ok) setRecord(result.value);
      else setError(result.error.message);
    }).catch(() => { if (active) setError("The saved audit could not be opened."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [valid, channelId, startDate, endDate]);
  async function refresh() {
    setRefreshing(true); setError("");
    try {
      const result = await window.desktop.syncAudit({ channelId, startDate, endDate });
      if (result.ok) setRecord(result.value);
      else setError(result.error.message);
    } catch {
      setError("The audit could not refresh. Your saved history is unchanged.");
    } finally { setRefreshing(false); }
  }
  const data = record?.data;
  const uploads = history?.channelId === channelId ? history.uploads?.rows ?? [] : [];
  const videos = data ? auditVideos(data.videos, uploads) : [];
  const ranked = [...videos].sort((a, b) => ORDERS[order].value(b) - ORDERS[order].value(a) || b.views - a.views);
  const sources = data ? sourceShares(data.sources, data.previous.sources) : [];
  const missing = new Set(data && uploads.length ? termsWithoutTitle(data.terms, uploads.map(row => row.title)).map(([term]) => term) : []);
  const listed = videos.reduce((sum, video) => sum + video.gained, 0);
  const freshness = record ? retentionFreshness(record.fetchedAt) : null;
  const flagged = (level: AuditVideo["level"]) => videos.filter(video => video.level === level);
  return <section className="retention-content" aria-label="Channel audit">
    <h2>Where your growth comes from</h2>
    <p className="field-note">Which videos bring subscribers, how viewers find you, and what they searched for. Each figure sits
      beside the same number of days before.</p>
    {history && <div className="retention-presets" role="group" aria-label="Audit date shortcuts">
      {([28, 90] as const).map(preset => <button key={preset} type="button" className="button secondary" disabled={refreshing}
        onClick={() => {
          const range = retentionPreset(history.startDate, history.endDate, preset);
          if (range) { setStartDate(range.startDate); setEndDate(range.endDate); }
        }}>Last {preset} days</button>)}
    </div>}
    <div className="daily-filters">
      <label htmlFor="audit-start">From</label>
      <input id="audit-start" type="date" value={startDate} disabled={refreshing} onChange={e => setStartDate(e.target.value)} />
      <label htmlFor="audit-end">To</label>
      <input id="audit-end" type="date" value={endDate} disabled={refreshing} onChange={e => setEndDate(e.target.value)} />
      <button type="button" className="button primary" disabled={!valid || !connection?.connected || refreshing}
        onClick={() => void refresh()}>{refreshing ? "Refreshing…" : "Refresh audit"}</button>
      {refreshing && <button type="button" className="button secondary"
        onClick={() => { void window.desktop.cancelAudit().catch(() => {}); }}>Stop refresh</button>}
    </div>
    {!valid && <p role="status">Choose a valid date range ending today or earlier.</p>}
    {!connection?.connected && <p role="status">Saved audits stay available offline. <button type="button" className="text-button"
      onClick={openSettings}>Connect YouTube</button> to refresh.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {loading && <p role="status">Opening the saved audit…</p>}
    {!loading && !record && valid && <p role="status">Nothing saved for these dates yet. Refresh to request it.</p>}
    {record && data && <>
      <p className="field-note">Saved {new Date(record.fetchedAt).toLocaleString()} for {record.query.startDate} through {record.query.endDate}.
        Before means {data.previous.startDate} through {data.previous.endDate}.{freshness?.stale &&
          ` This is ${freshness.ageDays} days old; refresh for newer data.`}</p>
      {data.total ? <Totals now={data.total} before={data.previous.total} /> : <p role="status">YouTube returned no totals for these dates.</p>}
      <section className="audience-section" aria-label="Traffic sources">
        <h3>How viewers find you</h3>
        {!sources.length ? <p role="status">YouTube returned no traffic sources for these dates.</p> : <>
          <div className="table-scroll"><table className="analytics-table">
            <thead><tr><th scope="col">Source</th><th scope="col">Views</th><th scope="col">Share of listed views</th>
              <th scope="col">Share before</th><th scope="col">Views before</th></tr></thead>
            <tbody>{sources.map(row => <tr key={row.code}>
              <td>{sourceLabel(row.code)}</td><td>{whole(row.views)}</td>
              <td><progress max={1} value={row.share ?? 0} aria-hidden="true" /> {percent(row.share)}</td>
              <td>{row.viewsBefore === null ? "Not reported" : percent(row.shareBefore)}</td>
              <td>{row.viewsBefore === null ? "Not reported" : whole(row.viewsBefore)}</td>
            </tr>)}</tbody>
          </table></div>
        </>}
      </section>
      <section className="audience-section" aria-label="Search terms">
        <h3>What they searched for on YouTube</h3>
        {!data.terms.length ? <p role="status">YouTube returned no search terms for these dates. It leaves them out when there are too few views.</p> : <>
          <div className="table-scroll"><table className="analytics-table">
            <thead><tr><th scope="col">Search</th><th scope="col">Views</th><th scope="col">Watch hours</th><th scope="col">Your titles</th></tr></thead>
            <tbody>{data.terms.map(([term, views, minutes]) => <tr key={term}>
              <td>{term}</td><td>{whole(views)}</td><td>{(minutes / 60).toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
              <td>{!uploads.length ? "Uploads not synced" : missing.has(term) ? "None say it" : "Covered"}</td>
            </tr>)}</tbody>
          </table></div>
          <p className="field-note">Up to {AUDIT_TERMS} searches with the most views of your videos. <button type="button" className="text-button"
            onClick={openKeywords}>Check where you rank</button></p>
        </>}
      </section>
      <section className="audience-section" aria-label="Subscribers by video">
        <h3>Which videos bring subscribers</h3>
        {!videos.length ? <p role="status">YouTube returned no videos for these dates.</p> : <>
          {(["higher", "lower"] as const).map(level => flagged(level).length > 0 && <p key={level}>
            <strong>{level === "higher" ? "Turning viewers into subscribers: " : "Watched, but few subscribe: "}</strong>
            {flagged(level).slice(0, 5).map(video => video.title ?? video.id).join(" · ")}
            {flagged(level).length > 5 && ` and ${flagged(level).length - 5} more`}</p>)}
          <div className="desk-filters"><label>Sort by
            <select value={order} onChange={e => { setOrder(e.target.value as Order); setShown(PAGE); }}>
              {(Object.keys(ORDERS) as Order[]).map(key => <option value={key} key={key}>{ORDERS[key].label}</option>)}
            </select></label></div>
          <div className="table-scroll"><table className="analytics-table">
            <thead><tr><th scope="col">Video</th><th scope="col">Views</th><th scope="col">Gained</th><th scope="col">Lost</th>
              <th scope="col">Gained per 1,000 views</th></tr></thead>
            <tbody>{ranked.slice(0, shown).map(video => <tr key={video.id}>
              <td>{video.title ?? video.id}</td><td>{whole(video.views)}</td><td>{whole(video.gained)}</td><td>{whole(video.lost)}</td>
              <td>{video.perThousand === null ? "Too few views" : video.perThousand.toFixed(1)}
                {video.typical !== null && <small> · typical {video.typical.toFixed(1)}</small>}
                {video.level && <small> · {video.level} than usual</small>}</td>
            </tr>)}</tbody>
          </table></div>
          {ranked.length > shown && <button type="button" className="text-button" onClick={() => setShown(ranked.length)}>Show all {ranked.length}</button>}
          <p className="field-note">These videos gained {whole(listed)} {data.total && `of ${whole(data.total.gained)} `}subscribers. The rest came
            from your channel page or elsewhere{data.partial && ", or from less viewed videos that are not listed"}. Typical is the middle value of your other
            videos of similar length with at least {MIN_RATE_VIEWS} views, and needs {MIN_RATE_PEERS} of them.</p>
        </>}
      </section>
      <p className="field-note">YouTube Analytics can lag by two or three days, so the newest dates may still grow.</p>
    </>}
  </section>;
}
