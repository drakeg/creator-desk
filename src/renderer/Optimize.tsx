import { useEffect, useRef, useState } from "react";
import type { OptimizationResult, OptimizationField, ApprovedMetadataUpdate } from "../shared/optimization";
import { DEFAULT_RULES, afterPendingOptimizationAutosave, appendSuggestedTag, changedOptimizationFields, conflictingOptimizationFields, draftFromOptimization, hasUnstoredOptimizationChanges, hasOptimizationDraftWork, needsMetadataReview, optimizationAdvice, prioritizeOptimizationVideos, reconcileOptimizationDraft, selectedMetadata, shouldAutosaveOptimizationDraft } from "../shared/optimization";
import { beginOptimizationOperation } from "../shared/optimization-operation";
import type { DraftOperation } from "../shared/optimization-operation";
import { ownedShortsUploads } from "../shared/owned-shorts";
import type { ChannelEvidence } from "../shared/evidence";
import { lostReferences } from "../shared/suggestions";
import type { ShortsState } from "../shared/shorts";
import type { Result } from "../shared/contracts";
import type { ChannelHistory, YouTubeState } from "../shared/youtube";
import { AIProvider } from "./AIProvider";
import { ChangeHistory, ChannelReview } from "./ChannelReview";
import { DraftVersions } from "./DraftVersions";
import { VideoEvidenceSummary, WhereToLook } from "./Evidence";
import { ThumbnailCompare } from "./ThumbnailCompare";
import { VideoSuggestions } from "./VideoSuggestions";

type Draft = ReturnType<typeof draftFromOptimization>;
const draftOf = draftFromOptimization;

/** Owner-only, immediately loaded video recommendations; publishing requires a separate approval flow. */
export function Optimize() {
  const [videos, setVideos] = useState<OptimizationResult[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<YouTubeState | null>(null);
  const [selectedFields, setSelectedFields] = useState<Record<string, OptimizationField[]>>({});
  const [pendingApproval, setPendingApproval] = useState<ApprovedMetadataUpdate | null>(null);
  const [applying, setApplying] = useState("");
  const [count, setCount] = useState(0);
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [onlyDraftWork, setOnlyDraftWork] = useState(false);
  const [priorityFirst, setPriorityFirst] = useState(false);
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [providers, setProviders] = useState<ShortsState["providers"] | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [opened, setOpened] = useState("");
  const [updates, setUpdates] = useState(0);
  const [evidence, setEvidence] = useState<ChannelEvidence | null>(null);
  const mounted = useRef(true);
  const [savedDrafts, setSavedDrafts] = useState<Record<string, boolean>>({});
  const [savedSnapshots, setSavedSnapshots] = useState<Record<string, Draft>>({});
  const [conflicts, setConflicts] = useState<Record<string, OptimizationField[]>>({});
  const [autosaveEnabled, setAutosaveEnabled] = useState<Record<string, boolean>>({});
  const autosaveInFlight = useRef(new Map<string, Promise<void>>());
  const autosavePaused = useRef(new Set<string>());
  // A synchronous per-video lock prevents two manual operations (or a publish)
  // from racing even before React has rendered a disabled button.
  const draftOperationBusy = useRef(new Map<string, DraftOperation>());
  const [draftOperations, setDraftOperations] = useState<Record<string, DraftOperation | undefined>>({});
  function beginDraftOperation(id: string, operation: DraftOperation): boolean {
    if (!beginOptimizationOperation(draftOperationBusy.current, id, operation)) return false;
    setDraftOperations(current => ({ ...current, [id]: operation }));
    return true;
  }
  function finishDraftOperation(id: string) {
    draftOperationBusy.current.delete(id);
    setDraftOperations(current => ({ ...current, [id]: undefined }));
  }

  /** Restore any saved draft for a video, then show it in the feed. */
  async function showVideo(video: OptimizationResult, first = false) {
    const id = video.videoId;
    const saved = await window.desktop.getOptimizationDraft({ videoId: id, channelId: video.channelId });
    if (!mounted.current) return;
    const restored = saved.ok && saved.value
      ? reconcileOptimizationDraft(saved.value.original, video, saved.value.draft)
      : null;
    setVideos(current => current.some(item => item.videoId === id) ? current
      : first ? [video, ...current] : [...current, video]);
    setDrafts(current => ({ ...current, [id]: current[id] ?? restored?.draft ?? draftOf(video) }));
    if (saved.ok && saved.value) {
      setSavedDrafts(current => ({ ...current, [id]: true }));
      setSavedSnapshots(current => ({ ...current, [id]: saved.value!.draft }));
      if (restored?.conflict) {
        setConflicts(current => ({
          ...current, [id]: conflictingOptimizationFields(saved.value!.original, video, saved.value!.draft),
        }));
        setNotice("A saved draft conflicts with newer YouTube metadata. Resolve affected fields before approval.");
      }
    } else if (!saved.ok) {
      setNotice("Saved drafts could not be read. Current YouTube metadata is shown.");
    }
    void window.desktop.getOwnVideoThumbnail({ videoId: id })
      .then(photo => {
        if (mounted.current && photo.ok && photo.value)
          setThumbnails(current => ({ ...current, [id]: photo.value! }));
      }).catch(() => {});
  }
  /** Bring a video from the channel check into the editor. Work in progress is kept. */
  async function openVideo(video: OptimizationResult) {
    if (!videos.some(item => item.videoId === video.videoId)) await showVideo(video, true);
    if (!mounted.current) return;
    setOnlyNeedsReview(false); setOnlyDraftWork(false);
    setOpened(video.videoId);
  }
  /** Open any synced upload by ID. Returns what went wrong, if anything. */
  async function openById(videoId: string): Promise<string | null> {
    const loaded = videos.find(item => item.videoId === videoId);
    if (loaded) { await openVideo(loaded); return null; }
    const result = await window.desktop.optimizeVideo({ videoId });
    if (!result.ok) return result.error.message;
    await openVideo(result.value);
    return null;
  }
  useEffect(() => {
    if (!opened) return;
    const card = document.getElementById(`optimize-${opened}`);
    card?.querySelector("details")?.setAttribute("open", "");
    card?.scrollIntoView({ block: "start" });
    card?.focus();
    setOpened("");
  }, [opened]);
  async function saveProvider(operation: () => Promise<Result<ShortsState>>) {
    setSavingProvider(true); setError("");
    try {
      const r = await operation();
      if (r.ok) setProviders(r.value.providers);
      else setError(r.error.message);
    } catch { setError("The provider settings could not be saved."); }
    finally { setSavingProvider(false); }
  }

  useEffect(() => {
    let active = true;
    mounted.current = true;
    void window.desktop.getDescriptionRules()
      .then(r => { if (active && r.ok) setRules(r.value); }).catch(() => {});
    void window.desktop.getChannelEvidence()
      .then(r => { if (active && r.ok) setEvidence(r.value); }).catch(() => {});
    void window.desktop.shorts.get()
      .then(r => { if (active && r.ok) setProviders(r.value.providers); }).catch(() => {});
    async function load() {
      try {
        const [connection, history] = await Promise.all([
          window.desktop.getYouTube(), window.desktop.getChannelHistory(),
        ]);
        if (!active) return;
        if (connection.ok) setEditor(connection.value);
        if (!connection.ok || !history.ok) {
          setError("Your YouTube channel history could not be loaded.");
          return;
        }
        const own = ownedShortsUploads(
          connection.value as YouTubeState, history.value as ChannelHistory | null,
        ).slice(0, 8);
        setCount(own.length);
        if (!own.length) return;
        // Bounded, sequential loading avoids a burst of YouTube Data API requests.
        for (const item of own) {
          if (!active) return;
          const result = await window.desktop.optimizeVideo({ videoId: item.id });
          if (!active) return;
          if (result.ok) {
            await showVideo(result.value);
          } else {
            setNotice("Some video recommendations could not be loaded. Use Refresh to retry.");
          }
        }
      } catch {
        if (active) setError("Could not load recommendations. Your saved YouTube data is unchanged.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!editor?.editingPending) return;
    let active = true;
    const timer = setInterval(() => {
      void window.desktop.getYouTube().then(result => {
        if (active && result.ok) setEditor(result.value);
      }).catch(() => {});
    }, 900);
    return () => { active = false; clearInterval(timer); };
  }, [editor?.editingPending]);

  // Autosave is local, opt-in per video and never enables YouTube publishing.
  // A single in-flight write per video prevents older snapshots overtaking newer
  // edits; completing a write re-evaluates any edits made during that write.
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const video of videos) {
      const id = video.videoId;
      const draft = drafts[id];
      if (!draft || !!applying || autosavePaused.current.has(id) || autosaveInFlight.current.has(id)) continue;
      const snapshot = savedDrafts[id] ? savedSnapshots[id] : draftOf(video);
      if (!snapshot || !shouldAutosaveOptimizationDraft(
        !!autosaveEnabled[id], draft, snapshot, conflicts[id] ?? [])) continue;
      timers.push(setTimeout(() => {
        if (autosavePaused.current.has(id) || autosaveInFlight.current.has(id)) return;
        const write = window.desktop.saveOptimizationDraft({
          videoId: id, channelId: video.channelId,
          saved: { original: video, draft },
        }).then(result => {
          if (!result.ok) {
            setError("Automatic local draft save failed. Your edits remain visible.");
            return;
          }
          setSavedDrafts(current => ({ ...current, [id]: true }));
          setSavedSnapshots(current => ({ ...current, [id]: { ...draft } }));
        }).catch(() => {
          setError("Automatic local draft save failed. Your edits remain visible.");
        }).finally(() => {
          autosaveInFlight.current.delete(id);
          // A changed snapshot triggers the next debounced save if edits arrived
          // during this write; unsuccessful writes remain available for manual retry.
        });
        autosaveInFlight.current.set(id, write);
      }, 1800));
    }
    return () => timers.forEach(clearTimeout);
  }, [videos, drafts, conflicts, autosaveEnabled, savedDrafts, savedSnapshots, applying]);

  async function grantEditing() {
    setError("");
    try {
      const result = await window.desktop.enableYouTubeEditing();
      if (result.ok) setEditor(result.value);
      else setError(result.error.message);
    } catch {
      setError("Could not start Google editing authorization.");
    }
  }
  const proposals = (video: OptimizationResult) => {
    const draft = drafts[video.videoId];
    if (!draft) return null;
    const tags = draft.tags.split(",").map(t => t.trim()).filter(Boolean);
    const fields = selectedFields[video.videoId] ?? [];
    const proposed = selectedMetadata(video, {
      title: draft.title, description: draft.description, tags,
    }, fields);
    return { proposed, approvedFields: fields };
  };
  function toggleApproval(videoId: string, field: OptimizationField, checked: boolean) {
    setSelectedFields(current => {
      const fields = current[videoId] ?? [];
      return { ...current, [videoId]: checked
        ? [...fields.filter(item => item !== field), field]
        : fields.filter(item => item !== field) };
    });
    setPendingApproval(null);
  }
  function review(video: OptimizationResult) {
    const selection = proposals(video);
    if (!selection || !selection.approvedFields.length) return;
    if ((conflicts[video.videoId] ?? []).length) {
      setError("Resolve the conflicting draft fields before reviewing changes.");
      return;
    }
    const { proposed, approvedFields } = selection;
    const changed = approvedFields.some(field => field === "tags"
      ? JSON.stringify(proposed.tags) !== JSON.stringify(video.tags)
      : proposed[field] !== video[field]);
    if (!changed) {
      setError("Select at least one field with an actual change.");
      return;
    }
    setError("");
    // Freeze the reviewed values; later text edits can't silently modify approval.
    setPendingApproval({
      original: video, proposed, approvedFields: [...approvedFields], approved: true,
    });
  }
  async function apply(video: OptimizationResult) {
    const approval = pendingApproval;
    if (!approval || approval.original.videoId !== video.videoId || !editor?.editingConnected) return;
    if (!beginDraftOperation(video.videoId, "publish")) {
      setError("A local draft operation is already in progress for this video.");
      return;
    }
    // Pause pending local autosaves before invoking an approved YouTube update.
    autosavePaused.current.add(video.videoId);
    setApplying(video.videoId); setError(""); setNotice("");
    try {
      const response = await window.desktop.applyApprovedMetadata(approval);
      if (!response.ok) { setError(response.error.message); return; }
      setVideos(current => current.map(v => v.videoId === video.videoId ? response.value : v));
      setDrafts(current => ({ ...current, [video.videoId]: draftOf(response.value) }));
      setUpdates(current => current + 1);
      setSavedSnapshots(current => ({ ...current, [video.videoId]: draftOf(response.value) }));
      // Drain any already-submitted save so it cannot recreate a published draft.
      // A published draft is no longer an unfinished local draft.
      const removed = await afterPendingOptimizationAutosave(
        autosaveInFlight.current.get(video.videoId),
        () => window.desktop.removeOptimizationDraft({
          videoId: video.videoId, channelId: video.channelId,
        }),
      );
      if (removed.ok) setSavedDrafts(current => ({ ...current, [video.videoId]: false }));
      setSelectedFields(current => ({ ...current, [video.videoId]: [] }));
      setConflicts(current => ({ ...current, [video.videoId]: [] }));
      setNotice(`YouTube confirmed and saved the approved changes to "${response.value.title}".`);
    } catch {
      setError("Update result is uncertain. Check the video on YouTube before retrying.");
    } finally {
      autosavePaused.current.delete(video.videoId);
      finishDraftOperation(video.videoId);
      setPendingApproval(null); setApplying("");
    }
  }
  async function refresh(videoId: string) {
    setRefreshing(videoId);
    setError("");
    try {
      const result = await window.desktop.optimizeVideo({ videoId });
      if (!result.ok) { setError(result.error.message); return; }
      const previous = videos.find(item => item.videoId === videoId);
      const existingDraft = drafts[videoId];
      const reconciled = previous && existingDraft
        ? reconcileOptimizationDraft(previous, result.value, existingDraft)
        : { draft: draftOf(result.value), preserved: false, conflict: false };
      setVideos(current => current.map(item => item.videoId === videoId ? result.value : item));
      setDrafts(current => ({ ...current, [videoId]: reconciled.draft }));
      const newConflicts = previous && existingDraft
        ? conflictingOptimizationFields(previous, result.value, existingDraft) : [];
      setConflicts(current => ({
        ...current, [videoId]: [
          ...new Set([...(current[videoId] ?? []).filter(field =>
            reconciled.draft[field] !== draftOf(result.value)[field]), ...newConflicts]),
        ],
      }));
      // A new remote baseline invalidates any prior field selections or approval.
      setSelectedFields(current => ({ ...current, [videoId]: [] }));
      setPendingApproval(null);
      if (reconciled.conflict || (conflicts[videoId] ?? []).length)
        setNotice("YouTube metadata changed while your draft was edited. Resolve conflicting fields before approval.");
      else if (reconciled.preserved) setNotice("Recommendations refreshed. Your unfinished edits were preserved; reselect any fields you want to approve.");
      else setNotice("Recommendations refreshed.");
    } catch {
      setError("Could not refresh this video. Its existing recommendations remain visible.");
    } finally { setRefreshing(""); }
  }
  function edit(videoId: string, key: keyof Draft, value: string) {
    setPendingApproval(null);
    setDrafts(current => ({
      ...current, [videoId]: { ...current[videoId]!, [key]: value },
    }));
  }
  function resolveConflict(video: OptimizationResult, field: OptimizationField, keepLocal: boolean) {
    if (!keepLocal) edit(video.videoId, field, draftOf(video)[field]);
    setConflicts(current => ({
      ...current, [video.videoId]: (current[video.videoId] ?? []).filter(key => key !== field),
    }));
    setSelectedFields(current => ({ ...current, [video.videoId]:
      (current[video.videoId] ?? []).filter(key => key !== field) }));
    setPendingApproval(null);
    setNotice(keepLocal
      ? `Kept your local ${field} draft. Review the changed field before separately approving it.`
      : `Restored the current YouTube ${field} in your local draft.`);
  }
  async function saveDraft(video: OptimizationResult) {
    const id = video.videoId;
    const draft = drafts[id];
    if (!draft) return;
    if ((conflicts[id] ?? []).length) {
      setError("Resolve conflicting fields before saving this draft.");
      return;
    }
    if (applying || !beginDraftOperation(id, "save")) {
      setError("Another draft operation is in progress for this video.");
      return;
    }
    // Pause any scheduled autosave and finish the in-flight older snapshot
    // before storing exactly the draft the creator explicitly chose to save.
    // Without this order a slower autosave could overwrite the manual save.
    autosavePaused.current.add(id);
    try {
      const saved = await afterPendingOptimizationAutosave(
        autosaveInFlight.current.get(id),
        () => window.desktop.saveOptimizationDraft({
          videoId: id, channelId: video.channelId,
          saved: { original: video, draft },
        }),
      );
      if (!saved.ok) { setError(saved.error.message); return; }
      setSavedDrafts(current => ({ ...current, [id]: true }));
      setSavedSnapshots(current => ({ ...current, [id]: { ...draft } }));
      setNotice("Draft saved locally. Publishing still requires separate approval.");
    } catch { setError("Could not save this draft."); }
    finally { autosavePaused.current.delete(id); finishDraftOperation(id); }
  }
  async function discardSavedDraft(video: OptimizationResult) {
    // Stop queued autosaves synchronously and drain an already-submitted write
    // before deleting; otherwise a slower save could resurrect the removed copy.
    const id = video.videoId;
    if (applying || !beginDraftOperation(id, "remove")) {
      setError("Another draft operation is in progress for this video.");
      return;
    }
    autosavePaused.current.add(id);
    setAutosaveEnabled(current => ({ ...current, [id]: false }));
    try {
      const removed = await afterPendingOptimizationAutosave(
        autosaveInFlight.current.get(id),
        () => window.desktop.removeOptimizationDraft({
          videoId: video.videoId, channelId: video.channelId,
        }),
      );
      if (!removed.ok) { setError(removed.error.message); return; }
      setSavedDrafts(current => ({ ...current, [video.videoId]: false }));
      setSavedSnapshots(current => ({ ...current, [video.videoId]: draftOf(video) }));
      setNotice("Saved copy removed. Your current unsaved edits remain visible.");
    } catch { setError("Could not remove saved draft."); }
    finally { autosavePaused.current.delete(id); finishDraftOperation(id); }
  }
  const needsReview = (video: OptimizationResult) => needsMetadataReview(video, rules);
  const reviewCount = videos.filter(needsReview).length;
  const hasDraftWork = (video: OptimizationResult) => hasOptimizationDraftWork(
    video, drafts[video.videoId], !!savedDrafts[video.videoId], conflicts[video.videoId] ?? [],
  );
  const draftWorkCount = videos.filter(hasDraftWork).length;
  const filteredVideos = onlyDraftWork ? videos.filter(hasDraftWork)
    : onlyNeedsReview ? videos.filter(needsReview) : videos;
  const visibleVideos = priorityFirst
    ? prioritizeOptimizationVideos(filteredVideos, drafts, savedDrafts, conflicts, rules)
    : filteredVideos;
  return <section className="research-content" aria-label="Video optimization recommendations">
    <div className="studio-intro">
      <h2>Recommendations for your channel</h2>
      <p>Creator Desk reviews your latest synced uploads automatically. Video thumbnails appear beside
        practical recommendations; expand any video to refine a draft. No changes are sent to YouTube
        without a separate approval and write-permission workflow.</p>
    </div>
    <section className="optimize-editor-permission" aria-label="YouTube editing permissions">
      {editor?.editingConnected ? <p role="status">Editing permission connected. Changes still require your explicit approval.</p> :
        <div>
          <p><strong>Apply approved changes directly to YouTube.</strong> Viewing recommendations does not require editing access.</p>
          <p className="field-note">Google's YouTube editing permission is broad: it can also authorize deleting content and modifying comments. Creator Desk will only use it for a change you explicitly approve.</p>
          <button type="button" className="button secondary"
            disabled={!editor?.connected || editor?.editingPending}
            onClick={() => void grantEditing()}>
            {editor?.editingPending ? "Authorizing with Google…" : "Enable approved YouTube updates"}
          </button>
          {editor?.editingError && <p className="alert" role="alert">{editor.editingError}</p>}
        </div>}
    </section>
    <details className="reply-settings">
      <summary>Video suggestions · AI {providers?.metadata?.config.allowed ? "on" : "off"}</summary>
      <p>Optional. Use your own AI provider, including Ollama on this computer, for title, description and tag ideas.
        Suggestions only fill your local drafts. They can never update YouTube.</p>
      {providers && <AIProvider key={JSON.stringify(providers.metadata?.config ?? null)} purpose="metadata"
        status={providers.metadata} disabled={savingProvider} perform={saveProvider}/>}
    </details>
    <WhereToLook evidence={evidence} onOpen={openById}/>
    <ChannelReview connected={!!editor?.connected} rules={rules} onRules={setRules} onOpen={openVideo}/>
    <ChangeHistory revision={updates}/>
    {loading && <p role="status">Checking your own videos and preparing recommendations…</p>}
    {!loading && !count && <p className="field-note">Connect your YouTube channel and sync uploads in Dashboard
      to receive automatic recommendations. Public and competitor videos are excluded.</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {!!videos.length && <section className="optimize-filters" aria-label="Filter optimization recommendations">
      <label className="field-note">
        <input type="checkbox" checked={onlyNeedsReview}
          onChange={e => {
            setOnlyNeedsReview(e.target.checked);
            if (e.target.checked) setOnlyDraftWork(false);
          }} />
        Show only videos needing review ({reviewCount} of {videos.length} checked)
      </label>
      <label className="field-note">
        <input type="checkbox" checked={onlyDraftWork}
          onChange={e => {
            setOnlyDraftWork(e.target.checked);
            if (e.target.checked) setOnlyNeedsReview(false);
          }} />
        Show videos with local draft work ({draftWorkCount} of {videos.length} checked)
      </label>
      <label className="field-note">
        <input type="checkbox" checked={priorityFirst}
          onChange={e => setPriorityFirst(e.target.checked)} />
        Put actions first: conflicts, unsaved edits, saved drafts, metadata gaps
      </label>
      <p className="field-note">The two filters are mutually exclusive. Action priority only sorts loaded videos and is not a reach or performance score. Filters and sorting do not make API requests or approve or publish edits.</p>
    </section>}
    {!loading && onlyNeedsReview && visibleVideos.length === 0 && count > 0 &&
      <p role="status">No loaded videos currently have basic metadata gaps. Show all videos to review everything.</p>}
    {!loading && onlyDraftWork && visibleVideos.length === 0 && count > 0 &&
      <p role="status">No loaded videos have saved copies, unsaved edits or unresolved conflicts. Show all videos to begin editing.</p>}
    <div className="optimize-feed">
      {visibleVideos.map(video => {
        const advice = optimizationAdvice(video, rules);
        const draft = drafts[video.videoId];
        const editedFields = draft ? changedOptimizationFields(video, draft) : [];
        const savedSnapshot = savedDrafts[video.videoId]
          ? savedSnapshots[video.videoId] : draftOf(video);
        const unsavedChanges = !!draft && hasUnstoredOptimizationChanges(draft, savedSnapshot);
        const conflictingFields = conflicts[video.videoId] ?? [];
        const selected = proposals(video);
        const hasSelectedChanges = !!selected && selected.approvedFields.some(field =>
          field === "tags" ? JSON.stringify(selected.proposed.tags) !== JSON.stringify(video.tags)
            : selected.proposed[field] !== video[field]);
        const approval = pendingApproval?.original.videoId === video.videoId
          ? pendingApproval : null;
        return <article className="optimize-feed-card" key={video.videoId} id={`optimize-${video.videoId}`} tabIndex={-1}>
          <div className="optimize-feed-media">
            {thumbnails[video.videoId] ?
              <img src={thumbnails[video.videoId]} alt={`Thumbnail for ${video.title}`} /> :
              <div className="optimize-thumbnail-placeholder" role="img" aria-label="Thumbnail unavailable">
                Thumbnail unavailable
              </div>}
            <p className="field-note">Your video · {video.videoId}</p>
            <button className="button secondary" type="button"
              disabled={refreshing === video.videoId}
              onClick={() => void refresh(video.videoId)}>
              {refreshing === video.videoId ? "Refreshing…" : "Refresh recommendations"}
            </button>
          </div>
          <div className="optimize-feed-advice">
            <h3>{video.title}</h3>
            <p className="field-note">Checked {new Date(video.fetchedAt).toLocaleString()}.
              Suggestions are content checks, not guaranteed growth.</p>
            {draft && <p className="field-note" role="status">
              {editedFields.length
                ? `Local proposed changes: ${editedFields.join(", ")}. `
                : "No proposed changes against current YouTube metadata. "}
              {unsavedChanges
                ? "Unsaved since the last local save."
                : savedDrafts[video.videoId]
                  ? "Local copy saved."
                  : "No unsaved local draft."}
            </p>}
            {!!conflictingFields.length && <p role="alert" className="alert">
              Saved draft differs from newer YouTube metadata in: {conflictingFields.join(", ")}.
              Resolve each field below before reviewing or approving changes.
            </p>}
            <VideoEvidenceSummary loaded={!!evidence}
              evidence={evidence?.videos.find(item => item.videoId === video.videoId)}/>
            <ul>{advice.tips.map((tip, i) => <li key={i}>
              <strong>{tip.label}</strong> ({tip.field}): {tip.reason}
            </li>)}</ul>
            {!!advice.candidateTags.length &&
              <div className="optimize-tag-suggestions">
                <p><strong>Possible tags from your title:</strong> Choose only phrases that accurately describe the video. Adding one edits your local draft; it does not approve or publish it.</p>
                <div className="youtube-actions">
                  {advice.candidateTags.map(tag => <button key={tag} type="button"
                    className="button secondary" aria-label={`Add tag ${tag} to draft`}
                    disabled={!draft || !!applying || draft.tags.split(",").some(t =>
                      t.trim().toLocaleLowerCase() === tag.toLocaleLowerCase())}
                    onClick={() => {
                      if (!draft) return;
                      edit(video.videoId, "tags", appendSuggestedTag(draft.tags, tag));
                    }}>+ {tag}</button>)}
                </div>
              </div>}
            <details>
              <summary>Edit recommendations for this video</summary>
              {draft && <div className="optimize-edit-fields">
                {conflictingFields.map(field => <div key={field} role="group"
                  aria-label={`Resolve ${field} conflict`}>
                  <p className="field-note">Conflicting {field}: your local draft differs from newer YouTube metadata.</p>
                  <div className="youtube-actions">
                    <button type="button" className="button secondary"
                      onClick={() => resolveConflict(video, field, true)}>Keep my {field} draft</button>
                    <button type="button" className="button secondary"
                      onClick={() => resolveConflict(video, field, false)}>Use current YouTube {field}</button>
                  </div>
                </div>)}
                {advice.suggestedDescriptionOpening && !draft.description.trim() &&
                  <div>
                    <p><strong>Suggested description starter:</strong> {advice.suggestedDescriptionOpening}</p>
                    <button type="button" className="button secondary"
                      onClick={() => edit(video.videoId, "description", advice.suggestedDescriptionOpening!)}>
                      Use starter in editable draft
                    </button>
                    <p className="field-note">This starter uses only your existing title. Review it against the video, replace the placeholder, and add appropriate sponsor/affiliate disclosures before approving any update.</p>
                  </div>}
                <VideoSuggestions video={video} draft={draft} provider={providers?.metadata}
                  disabled={!!applying || !!conflictingFields.length}
                  edit={(field, value) => edit(video.videoId, field, value)}/>
                <DraftVersions video={video} draft={draft} disabled={!!applying || !!conflictingFields.length}
                  load={version => {
                    setPendingApproval(null);
                    setSelectedFields(current => ({ ...current, [video.videoId]: [] }));
                    setDrafts(current => ({ ...current, [video.videoId]: version }));
                  }}/>
                <ThumbnailCompare title={draft.title || video.title} current={thumbnails[video.videoId]}/>
                <label>Proposed title
                  <textarea rows={2} maxLength={100} value={draft.title}
                    onChange={e => edit(video.videoId, "title", e.target.value)}/>
                </label>
                {editedFields.includes("title") && <button type="button" className="button secondary"
                  disabled={!!applying} onClick={() => edit(video.videoId, "title", video.title)}>
                  Restore current YouTube title
                </button>}
                <label>Proposed description
                  <textarea rows={5} maxLength={5000} value={draft.description}
                    onChange={e => edit(video.videoId, "description", e.target.value)}/>
                </label>
                {editedFields.includes("description") && <button type="button" className="button secondary"
                  disabled={!!applying} onClick={() => edit(video.videoId, "description", video.description)}>
                  Restore current YouTube description
                </button>}
                <label>Proposed tags (comma-separated)
                  <textarea rows={3} value={draft.tags}
                    onChange={e => edit(video.videoId, "tags", e.target.value)}/>
                </label>
                {editedFields.includes("tags") && <button type="button" className="button secondary"
                  disabled={!!applying} onClick={() => edit(video.videoId, "tags", video.tags.join(", "))}>
                  Restore current YouTube tags
                </button>}
                <label className="field-note">
                  <input type="checkbox" checked={!!autosaveEnabled[video.videoId]}
                    onChange={e => setAutosaveEnabled(current => ({
                      ...current, [video.videoId]: e.target.checked,
                    }))}/>
                  Automatically save this video's local draft after edits (this session only)
                </label>
                <p className="field-note">Autosave pauses for unresolved YouTube conflicts.
                  It never approves or publishes video changes.</p>
                <div className="youtube-actions">
                  <button type="button" className="button secondary"
                    disabled={!!conflictingFields.length || !!applying || !!draftOperations[video.videoId]}
                    onClick={() => void saveDraft(video)}>{draftOperations[video.videoId] === "save" ? "Saving draft…" : "Save draft locally"}</button>
                  {savedDrafts[video.videoId] && <button type="button" className="button secondary"
                    disabled={!!applying || !!draftOperations[video.videoId]}
                    onClick={() => void discardSavedDraft(video)}>{draftOperations[video.videoId] === "remove" ? "Removing saved copy…" : "Remove saved copy"}</button>}
                </div>
                <button type="button" className="button secondary" onClick={() => {
                  void navigator.clipboard.writeText(
                    `Title: ${draft.title}\n\nDescription:\n${draft.description}\n\nTags: ${draft.tags}`,
                  ).then(() => setNotice("Reviewed draft copied."))
                    .catch(() => setError("Could not copy this draft."));
                }}>Copy edited draft</button>
                <fieldset className="optimize-field-selection" disabled={!!applying}>
                  <legend>Choose exactly which changes to approve</legend>
                  <p className="field-note">Nothing is selected by default. Unchecked fields are kept unchanged on YouTube.</p>
                  {([
                    ["title", "Title", draft.title.trim() !== video.title],
                    ["description", "Description", draft.description !== video.description],
                    ["tags", "Tags", JSON.stringify(
                      draft.tags.split(",").map(t => t.trim()).filter(Boolean),
                    ) !== JSON.stringify(video.tags)],
                  ] as const).map(([field, label, changed]) =>
                    <label key={field}>
                      <input type="checkbox" aria-label={`Approve ${label.toLowerCase()} change`}
                        checked={(selectedFields[video.videoId] ?? []).includes(field)}
                        disabled={!changed || !!applying}
                        onChange={e => toggleApproval(video.videoId, field, e.target.checked)}/>
                      {label} {changed ? "— include this change" : "— no change"}
                    </label>)}
                </fieldset>
                <button type="button" className="button primary"
                  disabled={!editor?.editingConnected || !!applying || !!draftOperations[video.videoId] || !hasSelectedChanges ||
                    !!conflictingFields.length}
                  onClick={() => review(video)}>Review selected changes</button>
                {!editor?.editingConnected && <p className="field-note">Enable editing permission above to apply approved changes. Drafts can still be copied without it.</p>}
                {approval && <section className="optimize-approval"
                  role="dialog" aria-label="Approve exact YouTube metadata changes">
                  <h4>Review selected changes to {approval.original.title}</h4>
                  <p>Video ID: {approval.original.videoId}. Only the checked fields below will be updated. All other fields stay unchanged.</p>
                  {approval.approvedFields.includes("title") && approval.proposed.title !== approval.original.title && <div>
                    <strong>Title</strong><p>Before: {approval.original.title}</p><p>After: {approval.proposed.title}</p>
                  </div>}
                  {approval.approvedFields.includes("description") && approval.proposed.description !== approval.original.description && <div>
                    <strong>Description</strong><p>Before: {approval.original.description || "(empty)"}</p>
                    <p>After: {approval.proposed.description || "(empty)"}</p>
                    {lostReferences(approval.original.description, approval.proposed.description).length > 0 &&
                      <div className="alert" role="alert">This removes links or disclosures that are on YouTube now:
                        <ul>{lostReferences(approval.original.description, approval.proposed.description)
                          .map(item => <li key={item}>{item}</li>)}</ul></div>}
                  </div>}
                  {approval.approvedFields.includes("tags") &&
                    JSON.stringify(approval.proposed.tags) !== JSON.stringify(approval.original.tags) && <div>
                    <strong>Tags</strong><p>Before: {approval.original.tags.join(", ") || "(none)"}</p>
                    <p>After: {approval.proposed.tags.join(", ") || "(none)"}</p>
                  </div>}
                  <p className="field-note">Creator Desk will verify the current video before submitting only these approvals. If anything changed on YouTube, the update will stop. An uncertain request will not be automatically retried.</p>
                  <div className="youtube-actions">
                    <button className="button secondary" disabled={!!applying}
                      onClick={() => setPendingApproval(null)}>Cancel</button>
                    <button className="button primary" disabled={!!applying || !!draftOperations[video.videoId]}
                      onClick={() => void apply(video)}>
                      {applying ? "Verifying YouTube changes…" : "Confirm and update this YouTube video"}
                    </button>
                  </div>
                </section>}
              </div>}
            </details>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
