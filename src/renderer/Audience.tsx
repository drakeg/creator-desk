import { useEffect, useState } from "react";
import {
  ageLabel, audienceLabel, countryLabel, demographicGrid, volumeShares,
  type AudienceRecord, type VolumeRow,
} from "../shared/audience";
import type { ChannelHistory, YouTubeState } from "../shared/youtube";
import { retentionPreset } from "../shared/retention-range";
import { retentionFreshness } from "../shared/retention-freshness";

const TOP = 10;
const percent = (value: number | null) => value === null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
function Volume({ title, rows, total, label, empty }: {
  title: string; rows: VolumeRow[]; total: number | null;
  label: (code: string) => string; empty: string;
}) {
  const [all, setAll] = useState(false);
  const shares = volumeShares(rows);
  const visible = all ? shares.rows : shares.rows.slice(0, TOP);
  return <section className="audience-section" aria-label={title}>
    <h3>{title}</h3>
    {!rows.length ? <p role="status">{empty}</p> : <>
      <div className="table-scroll"><table className="analytics-table">
        <thead><tr><th scope="col">{title}</th><th scope="col">Views</th>
          <th scope="col">Share of listed views</th><th scope="col">Watch hours</th></tr></thead>
        <tbody>{visible.map((row) => <tr key={row.code}>
          <td>{label(row.code)}</td>
          <td>{row.views.toLocaleString()}</td>
          <td><progress max={1} value={row.share ?? 0} aria-hidden="true" /> {percent(row.share)}</td>
          <td>{(row.minutes / 60).toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
        </tr>)}</tbody>
      </table></div>
      {shares.rows.length > TOP && <button type="button" className="text-button"
        onClick={() => setAll(!all)}>{all ? "Show top 10" : `Show all ${shares.rows.length}`}</button>}
      <p className="field-note">Shares are out of the {shares.views.toLocaleString()} views listed here.
        {total !== null && total !== shares.views &&
          ` The channel total for these dates is ${total.toLocaleString()}; YouTube can leave out or round some activity.`}</p>
    </>}
  </section>;
}
export function Audience({ history, connection, openSettings }: {
  history: ChannelHistory | null; connection: YouTubeState | null; openSettings: () => void;
}) {
  const channelId = connection?.snapshot?.id ?? history?.channelId ?? "";
  const recent = history ? retentionPreset(history.startDate, history.endDate, 28) : null;
  const [startDate, setStartDate] = useState(recent?.startDate ?? "");
  const [endDate, setEndDate] = useState(recent?.endDate ?? "");
  const [record, setRecord] = useState<AudienceRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const valid = !!channelId && !!startDate && !!endDate && startDate <= endDate &&
    endDate <= new Date().toISOString().slice(0, 10);
  useEffect(() => {
    let active = true;
    setRecord(null); setError("");
    if (!valid) return;
    setLoading(true);
    void window.desktop.getAudience({ channelId, startDate, endDate }).then((result) => {
      if (!active) return;
      if (result.ok) setRecord(result.value);
      else setError(result.error.message);
    }).catch(() => { if (active) setError("Saved audience data could not be opened."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [valid, channelId, startDate, endDate]);
  async function refresh() {
    setRefreshing(true); setError("");
    try {
      const result = await window.desktop.syncAudience({ channelId, startDate, endDate });
      if (result.ok) setRecord(result.value);
      else setError(result.error.message);
    } catch {
      setError("Audience data could not refresh. Your saved history is unchanged.");
    } finally { setRefreshing(false); }
  }
  const freshness = record ? retentionFreshness(record.fetchedAt) : null;
  const grid = demographicGrid(record?.data.demographics ?? []);
  const total = record?.data.total?.views ?? null;
  return <section className="retention-content" aria-label="Audience analytics">
    <h2>Who is watching</h2>
    <p className="field-note">Where your views come from, what people watch on, and the age and gender
      groups YouTube can report. Each table stands alone; they cannot be combined.</p>
    {history && <div className="retention-presets" role="group" aria-label="Audience date shortcuts">
      {([28, 90, "all"] as const).map((preset) => <button key={preset} type="button"
        className="button secondary" disabled={refreshing} onClick={() => {
          const range = retentionPreset(history.startDate, history.endDate, preset);
          if (range) { setStartDate(range.startDate); setEndDate(range.endDate); }
        }}>{preset === "all" ? "All available history" : `Last ${preset} days`}</button>)}
    </div>}
    <div className="daily-filters">
      <label htmlFor="audience-start">From</label>
      <input id="audience-start" type="date" value={startDate} disabled={refreshing}
        onChange={(e) => setStartDate(e.target.value)} />
      <label htmlFor="audience-end">To</label>
      <input id="audience-end" type="date" value={endDate} disabled={refreshing}
        onChange={(e) => setEndDate(e.target.value)} />
      <button type="button" className="button primary" disabled={!valid || !connection?.connected || refreshing}
        onClick={() => void refresh()}>{refreshing ? "Refreshing…" : "Refresh audience"}</button>
      {refreshing && <button type="button" className="button secondary" onClick={() => {
        void window.desktop.cancelAudience().catch(() => {});
      }}>Stop refresh</button>}
    </div>
    {!valid && <p role="status">Choose a valid date range ending today or earlier.</p>}
    {!connection?.connected && <p role="status">Saved audience data stays available offline. <button
      type="button" className="text-button" onClick={openSettings}>Connect YouTube</button> to refresh.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {loading && <p role="status">Opening saved audience data…</p>}
    {!loading && !record && valid && <p role="status">Nothing saved for these dates yet. Refresh to request it.</p>}
    {record && <>
      <p className="field-note">Saved {new Date(record.fetchedAt).toLocaleString()} for {
        record.query.startDate} through {record.query.endDate}.{freshness?.stale &&
          ` This is ${freshness.ageDays} days old; refresh for newer data.`}</p>
      <Volume key={`c-${record.fetchedAt}`} title="Country" rows={record.data.countries} total={total}
        label={(code) => countryLabel(code)} empty="YouTube returned no country data for these dates." />
      <Volume title="Device" rows={record.data.devices} total={total}
        label={audienceLabel} empty="YouTube returned no device data for these dates." />
      <Volume title="Subscription" rows={record.data.subscribed} total={total}
        label={audienceLabel} empty="YouTube returned no subscription data for these dates." />
      <section className="audience-section" aria-label="Age and gender">
        <h3>Age and gender</h3>
        {!grid.ages.length ? <p role="status">YouTube returned no age or gender data for these dates.
          It withholds these groups when there are too few eligible viewers. This does not mean zero.</p> : <>
          <div className="table-scroll"><table className="analytics-table">
            <thead><tr><th scope="col">Age</th>{grid.genders.map((gender) =>
              <th scope="col" key={gender}>{audienceLabel(gender)}</th>)}</tr></thead>
            <tbody>{grid.ages.map(({ age, values }) => <tr key={age}>
              <td>{ageLabel(age)}</td>
              {values.map((value, index) => <td key={grid.genders[index]}>{value === null
                ? "Not reported" : `${value.toFixed(1)}%`}</td>)}
            </tr>)}</tbody>
          </table></div>
          <p className="field-note">Percentages are YouTube's own, out of signed-in viewers it can
            classify, not all views. The groups shown add up to {grid.returned.toFixed(1)}%.
            "Not reported" means withheld or unavailable, not zero.</p>
        </>}
      </section>
    </>}
  </section>;
}
