import { useState } from "react";
import {
  MIN_IMPRESSIONS, videosToReview,
  type ChangeResult, type ChannelEvidence, type EvidenceFocus, type ReachTotals, type VideoEvidence,
} from "../shared/evidence";

const percent = (value: number) => `${value.toFixed(1)}%`;
const count = (value: number | null) => value === null ? "no data" : value.toLocaleString();
const COMPARED = { lower: "Lower than", typical: "Close to", higher: "Higher than" };
const FOCUS: Record<EvidenceFocus, string> = {
  packaging: "Title and thumbnail", opening: "First 30 seconds",
};
const ADVICE: Record<EvidenceFocus, string> = {
  packaging: "People were shown this video but chose it less often than your similar videos. Check the title and thumbnail first.",
  opening: "More viewers left early than YouTube sees on videos of similar length. Check that the opening delivers what the title promises.",
};

/** Measured facts for one video. They show where to look, not why it happened. */
export function VideoEvidenceSummary({ evidence, loaded }: { evidence: VideoEvidence | undefined; loaded: boolean }) {
  if (!loaded) return null;
  const clicks = evidence?.clicks;
  const opening = evidence?.opening;
  return <section className="evidence" aria-label="Saved performance">
    <h4>Saved performance</h4>
    {!clicks && !opening && <p className="field-note">No saved Reach or Retention data for this video yet.
      Sync them in Dashboard to see it here.</p>}
    <dl>
      {clicks && <div><dt>Click-through rate</dt><dd>
        {clicks.ctr === null ? "Not available" : percent(clicks.ctr)}
        {clicks.impressions !== null && ` from ${count(clicks.impressions)} impressions`}
        <small>{clicks.ok
          ? `${COMPARED[clicks.level]} ${percent(clicks.typical)}, the middle of ${clicks.peers} similar-length videos of yours`
          : `${clicks.reason}.`}</small>
      </dd></div>}
      {opening && <div><dt>Still watching at 0:30</dt><dd>
        {percent(opening.watching * 100)}
        <small>{COMPARED[opening.level]} YouTube's middle for videos of similar length,
          {" "}{opening.startDate} to {opening.endDate}</small>
      </dd></div>}
    </dl>
    {evidence?.focus.map(focus => <p key={focus}><strong>{FOCUS[focus]}:</strong> {ADVICE[focus]}</p>)}
  </section>;
}

/** Every synced upload whose saved figures point somewhere, not only the latest eight. */
export function WhereToLook({ evidence, onOpen }: {
  evidence: ChannelEvidence | null;
  onOpen: (videoId: string) => Promise<string | null>;
}) {
  const [limit, setLimit] = useState(10);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const found = evidence ? videosToReview(evidence.videos) : [];
  async function open(videoId: string) {
    setBusy(videoId); setError("");
    try { setError(await onOpen(videoId) ?? ""); }
    catch { setError("That video could not be opened. Nothing was changed."); }
    finally { setBusy(""); }
  }
  return <details className="channel-review">
    <summary>Where to look first{evidence ? ` (${found.length})` : ""}</summary>
    <p className="field-note">Uses the Reach and Retention data saved on this computer. Videos with the most impressions come first.
      Traffic sources, topic and age also affect these figures, so treat them as a place to start.</p>
    {evidence && <p>{evidence.reach
      ? `Reach: ${evidence.reach.days} saved ${evidence.reach.days === 1 ? "day" : "days"}, ${evidence.reach.firstDay} to ${evidence.reach.lastDay}.`
      : "Reach: no saved days. Turn on reach reporting in Dashboard → Reach."}
      {" "}Retention: {evidence.curves} {evidence.curves === 1 ? "video" : "videos"} with a saved curve.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {evidence && !found.length && <p>No video stands out in the saved data.</p>}
    <ul className="suggestion-list" aria-label="Videos to look at first">
      {found.slice(0, limit).map(video => <li key={video.videoId}>
        <div><strong>{video.title}</strong><p>{[
          video.focus.map(focus => FOCUS[focus]).join(", "),
          ...(video.clicks?.ok ? [`${percent(video.clicks.ctr)} click-through, usually ${percent(video.clicks.typical)}`] : []),
          ...(video.clicks?.impressions != null ? [`${count(video.clicks.impressions)} impressions`] : []),
        ].join(" · ")}</p></div>
        <button type="button" className="button secondary" disabled={!!busy}
          aria-label={`Open ${video.title} to edit`} onClick={() => void open(video.videoId)}>
          {busy === video.videoId ? "Opening…" : "Open"}</button>
      </li>)}
    </ul>
    {found.length > limit && <button type="button" className="button secondary"
      onClick={() => setLimit(limit + 10)}>Show 10 more</button>}
  </details>;
}

const rate = (side: ReachTotals) => side.ctr === null ? "no data" : percent(side.ctr);
/** Before and after one confirmed change, beside the rest of the channel. */
export function ChangeResultView({ result }: { result: ChangeResult }) {
  if (result.status === "unavailable") return <p className="field-note">Before and after: {result.reason}</p>;
  if (result.status === "waiting") return <p className="field-note">Before and after: waiting for Reach reports.
    {" "}{result.saved} of {result.needed} days saved since the change.</p>;
  return <div className="change-result">
    <div className="table-scroll"><table>
      <caption>{result.days} days before and after this change</caption>
      <thead><tr><th scope="col"></th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>
        <tr><th scope="row">Click-through rate</th><td>{rate(result.before)}</td><td>{rate(result.after)}</td></tr>
        <tr><th scope="row">Impressions</th><td>{count(result.before.impressions)}</td><td>{count(result.after.impressions)}</td></tr>
        <tr><th scope="row">Your other videos' rate</th><td>{rate(result.othersBefore)}</td><td>{rate(result.othersAfter)}</td></tr>
      </tbody>
    </table></div>
    <p className="field-note">{result.comparable
      ? "This shows what happened around the change, not proof that the change caused it."
      : `One side has under ${MIN_IMPRESSIONS} impressions or no click-through rate, so do not read much into the difference.`}</p>
  </div>;
}
