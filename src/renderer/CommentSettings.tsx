import { CHECK_MINUTES, dailyCheckUnits, type CommentCheckState } from "../shared/comment-replies";
import type { Result } from "../shared/contracts";
import type { ShortsState } from "../shared/shorts";
import type { YouTubeState } from "../shared/youtube";
import { AIProvider } from "./AIProvider";

const every = (minutes: number) => minutes < 60 ? `Every ${minutes} minutes` :
  minutes === 60 ? "Every hour" : `Every ${minutes / 60} hours`;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Opt-in checks. Off by default, and never described as running when the app is closed. */
export function CommentCheckControl({ checks, disabled, onChange }: {
  checks: CommentCheckState;
  disabled: boolean;
  onChange: (minutes: CommentCheckState["minutes"]) => void;
}) {
  return <div className="comment-checks">
    <div className="youtube-actions">
      <label htmlFor="comment-checks">Check for new comments</label>
      <select id="comment-checks" value={checks.minutes ?? ""} disabled={disabled}
        onChange={e => onChange(CHECK_MINUTES.find(n => n === Number(e.target.value)) ?? null)}>
        <option value="">Only when I refresh</option>
        {CHECK_MINUTES.map(n => <option value={n} key={n}>{every(n)} while the app is open</option>)}
      </select>
      {checks.minutes && checks.paused && <button className="button secondary" type="button" disabled={disabled}
        onClick={() => onChange(checks.minutes)}>Resume checks</button>}
    </div>
    {checks.minutes && <p className="field-note" role="status">
      {checks.checking ? "Checking now…" : checks.paused ? "Checks are paused." :
        checks.nextAt && `Next check around ${time(checks.nextAt)}.`}
      {" "}Checks cover the newest 100 threads of this channel, only while Creator Desk is running and this channel is selected.
      They use up to {dailyCheckUnits(checks.minutes)} of the 10,000 units a Google project normally gets each day.
    </p>}
    {checks.error && <p className="alert" role="alert">The last check did not finish. {checks.error}</p>}
  </div>;
}

/** Posting needs its own Google permission. Reading comments works without it. */
export function ReplySettings({ connection, providers, busy, onAllow, perform }: {
  connection: YouTubeState | null;
  providers: ShortsState["providers"] | null;
  busy: boolean;
  onAllow: () => void;
  perform: (operation: () => Promise<Result<ShortsState>>) => Promise<void>;
}) {
  const replies = providers?.replies;
  return <details className="reply-settings">
    <summary>Posting replies · {connection?.editingConnected ? "allowed" : "not allowed yet"}
      {" · "}AI drafts {replies?.config.allowed ? "on" : "off"}</summary>
    {connection?.editingConnected ? <p>Posting is allowed for {connection.snapshot?.title}. Each reply still needs your confirmation.</p> : <>
      <p>Posting needs a separate Google permission, the same one used for approved video edits. Reading comments keeps working without it.</p>
      <p className="field-note">Google's permission is broad: it also covers editing and deleting videos and comments.
        Creator Desk uses it only for a change or reply you confirm.</p>
      <button className="button primary" type="button" disabled={busy || !connection?.connected || connection.editingPending}
        onClick={onAllow}>{connection?.editingPending ? "Authorizing with Google…" : "Allow posting replies"}</button>
      {connection?.editingError && <p className="alert" role="alert">{connection.editingError}</p>}
    </>}
    {providers && <AIProvider key={JSON.stringify(replies?.config ?? null)} purpose="replies" status={replies}
      disabled={busy} perform={perform}/>}
  </details>;
}
