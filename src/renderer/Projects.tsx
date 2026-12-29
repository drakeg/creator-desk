import { useEffect, useRef, useState } from "react";
import type { Result } from "../shared/contracts";
import {
  emptyIdea, ideaProgress, IDEA_STATUSES, selectIdeas,
  type IdeaDraft, type IdeaRecord, type IdeaSort, type IdeaStatus,
} from "../shared/ideas";
import { IdeaEditor, SourceText, statusLabels, toDraft } from "./IdeaEditor";

export function Projects() {
  const [ideas, setIdeas] = useState<IdeaRecord[] | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<IdeaStatus | "active" | "all">("active");
  const [sort, setSort] = useState<IdeaSort>("ready");
  const [editing, setEditing] = useState<{ id?: string; draft: IdeaDraft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const latestEdit = useRef(0);
  useEffect(() => {
    let active = true;
    void window.desktop.listIdeas().then((result) => {
      if (!active) return;
      if (result.ok) setIdeas(result.value);
      else setError(result.error.message);
    }).catch(() => { if (active) setError("Saved ideas could not be loaded."); });
    return () => { active = false; };
  }, []);
  async function run<T>(operation: () => Promise<Result<T>>, done: (value: T) => void) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await operation();
      if (result.ok) done(result.value);
      else setError(result.error.message);
    } catch {
      setError("That did not work. Your saved ideas are unchanged.");
    } finally { setBusy(false); }
  }
  /** Show quick edits at once; a late reply must not undo a newer edit. */
  async function change(idea: IdeaRecord, next: Partial<IdeaDraft>) {
    const edit = ++latestEdit.current;
    setError(""); setMessage("");
    setIdeas((all) => all?.map((item) => item.id === idea.id ? { ...item, ...next } : item) ?? null);
    const result = await window.desktop.saveIdea({
      id: idea.id, value: { ...toDraft(idea), ...next },
    }).catch(() => null);
    if (result?.ok) {
      if (edit === latestEdit.current) setIdeas(result.value);
      return;
    }
    setError(result?.error.message ?? "That change could not be saved.");
    const saved = await window.desktop.listIdeas().catch(() => null);
    if (saved?.ok && edit === latestEdit.current) setIdeas(saved.value);
  }
  function remove(idea: IdeaRecord) {
    if (!window.confirm(`Permanently delete "${idea.title}"? Use Archived to keep it.`)) return;
    void run(() => window.desktop.removeIdea({ id: idea.id }),
      (value) => { setIdeas(value); setMessage("Idea deleted."); });
  }
  const visible = selectIdeas(ideas ?? [], { search, status, sort });
  return (
    <section className="research-content" aria-label="Video idea projects">
      <div className="studio-intro">
        <h2>Turn research into your next video</h2>
        <p>Keep each idea's hook, angle, sources and to-dos together. Everything here stays on
          this computer and is included in your backups.</p>
      </div>
      <div className="change-toolbar">
        <button type="button" className="button primary"
          onClick={() => setEditing({ draft: emptyIdea() })}>New idea</button>
      </div>
      {ideas && ideas.length > 0 && <>
        <div className="change-summary" aria-label="Ideas by status">
          {IDEA_STATUSES.map((value) => <p key={value}>
            <strong>{ideas.filter((idea) => idea.status === value).length}</strong> {statusLabels[value]}
          </p>)}
        </div>
        <div className="desk-filters">
          <label>Search ideas
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <label>Show ideas
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="active">In progress</option>
              <option value="all">All</option>
              {IDEA_STATUSES.map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
            </select></label>
          <label>Sort ideas
            <select value={sort} onChange={(e) => setSort(e.target.value as IdeaSort)}>
              <option value="ready">Closest to done</option>
              <option value="recent">Recently updated</option>
            </select></label>
        </div>
        <p className="field-note">Closest to done uses your own status and finished steps. It does
          not predict views or demand.</p>
      </>}
      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {ideas?.length === 0 && <p>No ideas yet. Start one here, or choose <strong>Save an idea</strong> on
        any video in Research or Competitors to keep its source with it.</p>}
      {ideas && ideas.length > 0 && !visible.length && <p role="status">No ideas match these filters.</p>}
      <div className="research-results">
        {visible.map((idea) => {
          const progress = ideaProgress(idea);
          return <article className="change-card research-result" key={idea.id} aria-label={idea.title}>
            <h3>{idea.title}</h3>
            {progress.next && <p><strong>Next:</strong> {progress.next}</p>}
            {idea.hook && <p><strong>Hook:</strong> {idea.hook}</p>}
            {idea.angle && <p><strong>Angle:</strong> {idea.angle}</p>}
            {idea.tasks.length > 0 && <ul className="idea-checklist" aria-label="Checklist">
              {idea.tasks.map((task, index) => <li key={index}><label>
                <input type="checkbox" checked={task.done}
                  onChange={(e) => void change(idea, {
                    tasks: idea.tasks.map((old, i) => i === index ? { ...old, done: e.target.checked } : old),
                  })} /><span>{task.text}</span></label></li>)}
            </ul>}
            {idea.notes && <p>{idea.notes}</p>}
            {idea.sources.map((source) => <div className="idea-task" key={source.videoId}>
              <SourceText source={source} />
              <button type="button" className="text-button"
                aria-label={`Open source ${source.title} on YouTube`}
                onClick={() => void run(() => window.desktop.openResearchVideo({ videoId: source.videoId }), () => {})}>
                Open</button>
            </div>)}
            <p className="field-note">{progress.done} of {progress.total} steps done · updated {
              new Date(idea.updatedAt).toLocaleDateString()}</p>
            <div className="change-toolbar">
              <select aria-label={`Status of ${idea.title}`} value={idea.status}
                onChange={(e) => void change(idea, { status: e.target.value as IdeaStatus })}>
                {IDEA_STATUSES.map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
              </select>
              <button type="button" className="button secondary" disabled={busy}
                onClick={() => setEditing({ id: idea.id, draft: toDraft(idea) })}>Edit</button>
              <button type="button" className="text-button" disabled={busy}
                onClick={() => remove(idea)}>Delete</button>
            </div>
          </article>;
        })}
      </div>
      {editing && <IdeaEditor {...(editing.id ? { id: editing.id } : {})} initial={editing.draft}
        onClose={() => setEditing(null)}
        onSaved={(value) => { setIdeas(value); setEditing(null); setError(""); setMessage("Idea saved."); }} />}
    </section>
  );
}
