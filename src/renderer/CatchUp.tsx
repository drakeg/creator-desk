import { useEffect, useRef, useState } from "react";
import type { CatchUp as CatchUpState, CatchUpGroup } from "../shared/catch-up";
import type { Destination } from "./navigation";

/** One look at what arrived since last time. It reads saved data only and never contacts YouTube. */
export function CatchUp({ open, openKeywords }: {
  open: (page: Destination) => void; openKeywords: () => void;
}) {
  const [value, setValue] = useState<CatchUpState | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  async function load() {
    const result = await window.desktop.getCatchUp();
    if (!mounted.current) return;
    if (result.ok) { setValue(result.value); setError(""); } else setError(result.error.message);
  }
  useEffect(() => {
    mounted.current = true;
    const refresh = () => void load().catch(() => { if (mounted.current) setError("Recent activity could not be opened."); });
    refresh();
    // Checks and agents work in the background, so the card keeps up while Dashboard stays open.
    const timer = setInterval(refresh, 60_000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);
  async function seen() {
    if (!value) return;
    setSaving(true);
    try {
      const result = await window.desktop.markCaughtUp(value.look);
      if (result.ok) await load(); else if (mounted.current) setError(result.error.message);
    } catch {
      if (mounted.current) setError("This could not be saved. Try again.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  }
  const section = (title: string, { total, examples }: CatchUpGroup, label: string, page: Destination,
    go = () => open(page)) =>
    total > 0 && <li key={title}>
      <div>
        <strong>{title}</strong>
        {examples.map(item => <p key={item.id}>{item.text} <span className="field-note">· {item.detail}</span></p>)}
        {total > examples.length && <p className="field-note">and {total - examples.length} more</p>}
      </div>
      <button type="button" className="button secondary" onClick={go}>{label}</button>
    </li>;
  const count = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;
  const total = value ? value.comments.total + value.competitors.total + value.ranks.total + value.agents.total : 0;
  if (!value && !error) return null;
  return <section className="channel-sync catch-up" aria-label="Since you last looked">
    <div className="setting-row">
      <div>
        <h2>Since you last looked</h2>
        {value && <p>{value.since ? `Since ${new Date(value.since).toLocaleString()}` : "From the last 7 days"}</p>}
      </div>
      {total > 0 && <button type="button" className="button secondary" disabled={saving}
        onClick={() => void seen()}>Mark all as seen</button>}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {value && (total ? <ul className="suggestion-list">
      {section(count(value.comments.total, "new comment"), value.comments, "Open Comments", "Comments")}
      {section(count(value.competitors.total, "competitor change"), value.competitors, "Open Competitors", "Competitors")}
      {section(count(value.ranks.total, "rank change"), value.ranks, "Open Keywords", "Research", openKeywords)}
      {section(`${count(value.agents.total, "proposal")} from your agents`, value.agents,
        value.agents.drafts ? "Open Optimize" : "Open Projects", value.agents.drafts ? "Optimize" : "Projects")}
    </ul> : <p role="status">You are caught up.</p>)}
    {value && value.agents.drafts > 0 && value.agents.ideas > 0 && <p className="field-note">
      Agents' video drafts are in Optimize, under Saved versions. Their ideas are in Projects.</p>}
    <p className="field-note">From saved data. Refresh Comments, Competitors or Keywords, or turn on their checks, to bring in more.
      Marking as seen only clears this card.</p>
  </section>;
}
