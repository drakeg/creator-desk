import { useState } from "react";
import {
  CHECK_HOURS, UNITS_PER_CHECK,
  type CompetitorCheckState, type CompetitorEvent, type CompetitorRecord, type ViewRate,
} from "../shared/competitors";

const PAGE = 10;
const LABELS: Record<CompetitorEvent["kind"], string> = {
  upload: "New upload", breakout: "Breaking out", speed: "Speeding up", title: "New title", thumbnail: "New thumbnail",
};
const whole = (value: number) => Math.round(value).toLocaleString();
export const rateText = ({ perHour, hours }: ViewRate) =>
  `${perHour >= 10 ? whole(perHour) : perHour.toFixed(1)} views per hour, measured over ${
    hours >= 48 ? `${Math.round(hours / 24)} days` : hours >= 1.5 ? `${Math.round(hours)} hours` : `${Math.round(hours * 60)} minutes`}`;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Opt-in, and never described as running when the app is closed. */
export function CompetitorSchedule({ checks, channels, disabled, onChange }: {
  checks: CompetitorCheckState; channels: number; disabled: boolean;
  onChange: (hours: CompetitorCheckState["hours"]) => void;
}) {
  return <div className="comment-checks">
    <div className="youtube-actions">
      <label htmlFor="competitor-checks">Check these channels</label>
      <select id="competitor-checks" value={checks.hours ?? ""} disabled={disabled}
        onChange={e => onChange(CHECK_HOURS.find(n => n === Number(e.target.value)) ?? null)}>
        <option value="">Only when I update</option>
        {CHECK_HOURS.map(n => <option value={n} key={n}>Every {n} hours while the app is open</option>)}
      </select>
      {checks.hours && checks.paused && <button type="button" className="button secondary" disabled={disabled}
        onClick={() => onChange(checks.hours)}>Resume checks</button>}
    </div>
    {checks.hours && <p className="field-note" role="status">
      {checks.checking ? "Checking now…" : checks.paused ? "Checks are paused." :
        checks.nextAt ? `Next check around ${time(checks.nextAt)}.` : "Waiting for tomorrow's allowance."}
      {" "}Checks run only while Creator Desk is open with this channel selected, and a desktop notification tells you about changes.
      They use up to {Math.ceil(24 / checks.hours) * channels * UNITS_PER_CHECK} of the 10,000 units a Google project normally gets each day.
    </p>}
    {checks.error && <p className="alert" role="alert">The last check did not finish. {checks.error}</p>}
  </div>;
}

export function CompetitorChanges({ events, channels, disabled, onSeen, onOpen }: {
  events: CompetitorEvent[]; channels: CompetitorRecord[]; disabled: boolean;
  onSeen: () => void; onOpen: (videoId: string) => void;
}) {
  const [kind, setKind] = useState<CompetitorEvent["kind"] | "all">("all");
  const [shown, setShown] = useState(PAGE);
  const unseen = events.filter(event => !event.seen).length;
  const matching = events.filter(event => kind === "all" || event.kind === kind);
  return <section aria-label="What changed">
    <h2 className="desk-heading">What changed{unseen > 0 && ` · ${unseen} new`}</h2>
    {!events.length ? <p>Nothing yet. Changes appear after a channel's second check: new uploads, videos breaking out or
      speeding up, and new titles or thumbnails.</p> : <>
      <div className="desk-filters">
        <label>Show
          <select value={kind} onChange={e => { setKind(e.target.value as typeof kind); setShown(PAGE); }}>
            <option value="all">All changes ({events.length})</option>
            {(Object.keys(LABELS) as CompetitorEvent["kind"][]).map(value =>
              <option value={value} key={value}>{LABELS[value]} ({events.filter(event => event.kind === value).length})</option>)}
          </select></label>
        {unseen > 0 && <button type="button" className="button secondary" disabled={disabled} onClick={onSeen}>Mark all as seen</button>}
      </div>
      {!matching.length && <p role="status">No changes of this kind.</p>}
      <ul className="suggestion-list" aria-label="Changes on watched channels">
        {matching.slice(0, shown).map(event => <li key={event.id}>
          <div>
            <strong>{LABELS[event.kind]}{!event.seen && " · new"}: {event.title}</strong>
            {event.before && <p>Was: {event.before}</p>}
            <p>{channels.find(item => item.channelId === event.channelId)?.title} · noticed {new Date(event.at).toLocaleString()}
              {event.views !== null && ` · ${event.views.toLocaleString()} views then`}
              {event.perHour !== null && ` · ${whole(event.perHour)} per hour`}
              {event.ratio !== null && ` · ${event.ratio.toFixed(1)}× typical`}</p>
          </div>
          <button type="button" className="button secondary" aria-label={`Open ${event.title} on YouTube`} disabled={disabled}
            onClick={() => onOpen(event.videoId)}>Open</button>
        </li>)}
      </ul>
      {matching.length > shown && <button type="button" className="button secondary"
        onClick={() => setShown(count => count + PAGE)}>Show more ({matching.length - shown} left)</button>}
      <p className="field-note">The time is when a check noticed it, not when it happened. Changes are kept for 30 days.
        “Speeding up” means at least twice the views per hour of the check before. Thumbnails are compared for each channel's 10 newest uploads.</p>
    </>}
  </section>;
}
