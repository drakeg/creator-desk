import { useEffect, useRef, useState } from "react";
import { MAX_VERSIONS_PER_VIDEO, type DraftVersion } from "../shared/draft-versions";
import { draftFromOptimization, type OptimizationDraft, type OptimizationResult } from "../shared/optimization";
import type { Result } from "../shared/contracts";

/** Compare named wording side by side. Loading one edits the local draft only. */
export function DraftVersions({ video, draft, disabled, load }: {
  video: OptimizationResult;
  draft: OptimizationDraft;
  disabled: boolean;
  load: (draft: OptimizationDraft) => void;
}) {
  const [versions, setVersions] = useState<DraftVersion[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<{ draft: OptimizationDraft; loaded: DraftVersion } | null>(null);
  const active = useRef(true);
  const request = { videoId: video.videoId, channelId: video.channelId };
  const { videoId, channelId } = video;
  useEffect(() => {
    active.current = true;
    void window.desktop.listDraftVersions({ videoId, channelId }).then(r => {
      if (!active.current) return;
      if (r.ok) setVersions(r.value); else setError(r.error.message);
    }).catch(() => { if (active.current) setError("Saved versions could not be read."); });
    return () => { active.current = false; };
  }, [videoId, channelId]);
  async function change(work: () => Promise<Result<DraftVersion[]>>, done = () => {}) {
    setBusy(true); setError("");
    try {
      const r = await work();
      if (!active.current) return;
      if (r.ok) { setVersions(r.value); done(); } else setError(r.error.message);
    } catch { if (active.current) setError("That did not finish. Your draft is unchanged."); }
    finally { if (active.current) setBusy(false); }
  }
  const same = (a: OptimizationDraft, b: OptimizationDraft) =>
    a.title === b.title && a.description === b.description && a.tags === b.tags;
  const columns = [
    { id: "youtube", name: "On YouTube now", draft: draftFromOptimization(video) },
    { id: "editing", name: "Your draft", draft },
    ...(versions ?? []),
  ];
  return <details className="draft-versions">
    <summary>Saved versions{versions ? ` (${versions.length} of ${MAX_VERSIONS_PER_VIDEO})` : ""}</summary>
    <p className="field-note">Keep different wording to compare. Saving or loading a version never updates YouTube.</p>
    <div className="version-save">
      <label>Version name
        <input value={name} maxLength={40} placeholder="Shorter title" onChange={e => setName(e.target.value)}/></label>
      <button type="button" className="button secondary"
        disabled={busy || disabled || !name.trim() || !versions || versions.length >= MAX_VERSIONS_PER_VIDEO}
        onClick={() => void change(() => window.desktop.saveDraftVersion({ ...request, name, draft }), () => setName(""))}>
        Save this draft as a version</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {undo && same(draft, undo.loaded.draft) && <p role="status">Loaded "{undo.loaded.name}" into your draft.{" "}
      <button type="button" className="button secondary" disabled={disabled}
        onClick={() => { load(undo.draft); setUndo(null); }}>Undo</button></p>}
    {!!versions?.length && <ul className="version-list" aria-label={`Versions of ${video.title}`}>
      {columns.map(column => {
        const version = versions.find(item => item.id === column.id);
        return <li key={column.id}>
          <h5>{column.name}</h5>
          <p><strong>{column.draft.title || "(no title)"}</strong></p>
          <p className="field-note">{column.draft.title.length} of 100 characters</p>
          <p className="version-text">{column.draft.description || "(no description)"}</p>
          <p className="field-note">Tags: {column.draft.tags || "(none)"}</p>
          {version && <div className="youtube-actions">
            <button type="button" className="button secondary" disabled={busy || disabled || same(draft, version.draft)}
              aria-label={`Load ${version.name} into your draft`}
              onClick={() => { setUndo({ draft, loaded: version }); load(version.draft); }}>
              {same(draft, version.draft) ? "In your draft" : "Load"}</button>
            <button type="button" className="button secondary" disabled={busy} aria-label={`Remove version ${version.name}`}
              onClick={() => void change(() => window.desktop.removeDraftVersion({ ...request, id: version.id }))}>Remove</button>
          </div>}
        </li>;
      })}
    </ul>}
  </details>;
}
