import { useEffect, useState } from "react";
import {
  emptyIdea, IDEA_STATUSES, MAX_IDEA_TASKS,
  type IdeaDraft, type IdeaRecord, type IdeaSource, type IdeaStatus,
} from "../shared/ideas";
import { Modal } from "./Dialog";

export const statusLabels: Record<IdeaStatus, string> = {
  idea: "Idea", researching: "Researching", ready: "Ready",
  filming: "Filming", published: "Published", archived: "Archived",
};
export const toDraft = ({ title, hook, angle, notes, status, sources, tasks }: IdeaRecord): IdeaDraft =>
  ({ title, hook, angle, notes, status, sources, tasks });

interface EditorProps {
  id?: string;
  initial: IdeaDraft;
  onSaved: (ideas: IdeaRecord[]) => void;
  onClose: () => void;
}
export function IdeaEditor({ id, initial, onSaved, onClose }: EditorProps) {
  const [draft, setDraft] = useState(initial);
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (change: Partial<IdeaDraft>) => setDraft((current) => ({ ...current, ...change }));
  function addTask() {
    if (!task.trim() || draft.tasks.length >= MAX_IDEA_TASKS) return;
    update({ tasks: [...draft.tasks, { text: task.trim(), done: false }] });
    setTask("");
  }
  async function save() {
    setBusy(true); setError("");
    try {
      // A step typed but not yet added would otherwise be lost silently.
      const pending = task.trim() && draft.tasks.length < MAX_IDEA_TASKS
        ? [{ text: task.trim(), done: false }] : [];
      const result = await window.desktop.saveIdea({
        ...(id ? { id } : {}), value: { ...draft, tasks: [...draft.tasks, ...pending] },
      });
      if (result.ok) { onSaved(result.value); return; }
      setError(result.error.message);
    } catch {
      setError("The idea could not be saved. Try again.");
    }
    setBusy(false);
  }
  return (
    <Modal title={id ? "Edit idea" : "Save an idea"} busy={busy} onClose={onClose}>
      <form className="idea-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Your working title
          <input required minLength={3} maxLength={160} autoFocus value={draft.title}
            onChange={(e) => update({ title: e.target.value })} /></label>
        <label>Hook
          <textarea rows={2} maxLength={300} value={draft.hook}
            placeholder="What will the first few seconds promise?"
            onChange={(e) => update({ hook: e.target.value })} /></label>
        <label>Your angle
          <textarea rows={3} maxLength={1200} value={draft.angle}
            placeholder="What do you add that the sources do not?"
            onChange={(e) => update({ angle: e.target.value })} /></label>
        <label>Status
          <select value={draft.status} onChange={(e) => update({ status: e.target.value as IdeaStatus })}>
            {IDEA_STATUSES.map((status) =>
              <option key={status} value={status}>{statusLabels[status]}</option>)}
          </select></label>
        <fieldset>
          <legend>Checklist</legend>
          {draft.tasks.map((item, index) => <div className="idea-task" key={index}>
            <label><input type="checkbox" checked={item.done} onChange={(e) => update({
              tasks: draft.tasks.map((old, i) => i === index ? { ...old, done: e.target.checked } : old),
            })} /><span>{item.text}</span></label>
            <button type="button" className="text-button" aria-label={`Remove step ${item.text}`}
              onClick={() => update({ tasks: draft.tasks.filter((_, i) => i !== index) })}>Remove</button>
          </div>)}
          {draft.tasks.length < MAX_IDEA_TASKS && <div className="idea-add-task">
            <input aria-label="New checklist step" maxLength={160} value={task}
              placeholder="e.g. Film battery install"
              onChange={(e) => setTask(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTask(); } }} />
            <button type="button" className="button secondary" disabled={!task.trim()}
              onClick={addTask}>Add step</button>
          </div>}
        </fieldset>
        <label>Notes
          <textarea rows={3} maxLength={2000} value={draft.notes}
            onChange={(e) => update({ notes: e.target.value })} /></label>
        {draft.sources.length > 0 && <fieldset>
          <legend>Research sources</legend>
          {draft.sources.map((source) => <div className="idea-task" key={source.videoId}>
            <SourceText source={source} />
            <button type="button" className="text-button" aria-label={`Remove source ${source.title}`}
              onClick={() => update({
                sources: draft.sources.filter((item) => item.videoId !== source.videoId),
              })}>Remove</button>
          </div>)}
        </fieldset>}
        {error && <p className="alert" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save idea"}</button>
        </div>
      </form>
    </Modal>
  );
}
export function SourceText({ source }: { source: IdeaSource }) {
  return <span>{source.title} <small>
    {source.channelTitle} · published {new Date(source.publishedAt).toLocaleDateString()}
    {" · "}checked {new Date(source.checkedAt).toLocaleDateString()}
  </small></span>;
}

/** Lets a discovery screen turn a public video into an idea without leaving the page. */
export function useIdeaCapture() {
  const [ideas, setIdeas] = useState<IdeaRecord[]>([]);
  const [initial, setInitial] = useState<IdeaDraft | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    void window.desktop.listIdeas().then((result) => {
      if (active && result.ok) setIdeas(result.value);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return {
    button: (video: IdeaSource) => {
      const uses = ideas.filter((idea) =>
        idea.sources.some((item) => item.videoId === video.videoId)).length;
      return <>
        <button type="button" className="button primary"
          onClick={() => { setSaved(false); setInitial(emptyIdea([video])); }}>Save an idea</button>
        {uses > 0 && <span className="field-note">Used in {uses} saved {uses === 1 ? "idea" : "ideas"}</span>}
      </>;
    },
    /** Starts an idea from something other than a video, such as what viewers ask for. */
    start: (notes: string) => { setSaved(false); setInitial({ ...emptyIdea(), notes: notes.slice(0, 2000) }); },
    editor: <>
      {saved && <p role="status">Idea saved. Find it in Projects.</p>}
      {initial && <IdeaEditor initial={initial} onClose={() => setInitial(null)}
        onSaved={(next) => { setIdeas(next); setInitial(null); setSaved(true); }} />}
    </>,
  };
}
