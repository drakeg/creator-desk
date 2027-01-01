import { useEffect, useRef, useState } from "react";
import type { ShortsState, Clip } from "../shared/shorts";
import type { Result } from "../shared/contracts";
import type { ChannelHistory, YouTubeState } from "../shared/youtube";
import { ownedShortsUploads } from "../shared/owned-shorts";
import { AIProvider } from "./AIProvider";
import { TranscriptPanel } from "./TranscriptPanel";
import { selectClipBoundary } from "../shared/clip-selection";
export function ShortsStudio() {
  const [state, setState] = useState<ShortsState | null>(null);
  const [draft, setDraft] = useState<Clip | null>(null);
  const [working, setWorking] = useState(false);
  const [youtube, setYouTube] = useState<YouTubeState | null>(null);
  const [history, setHistory] = useState<ChannelHistory | null>(null);
  const [selectedUploadId, setSelectedUploadId] = useState("");
  const [uploadsLoaded, setUploadsLoaded] = useState(false);
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const previewEnd = useRef<number | null>(null);
  const hasJob = !!state?.job;
  useEffect(() => {
    let active = true;
    const load = () =>
      void window.desktop.shorts
        .get()
        .then((result) => {
          if (!active) return;
          if (result.ok) {
            setState(result.value);
            setDraft((current) => current ?? result.value.draft);
          } else setError(result.error.message);
        })
        .catch(() => {
          if (active) setError("Shorts Studio could not load.");
        });
    load();
    const timer = hasJob ? setInterval(load, 700) : undefined;
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [hasJob]);
  useEffect(() => {
    let active = true;
    void Promise.all([window.desktop.getYouTube(), window.desktop.getChannelHistory()])
      .then(([connection, records]) => {
        if (!active) return;
        if (connection.ok) setYouTube(connection.value);
        if (records.ok) setHistory(records.value);
        setUploadsLoaded(true);
      })
      .catch(() => { if (active) setUploadsLoaded(true); });
    return () => { active = false; };
  }, []);
  const ownedUploads = ownedShortsUploads(youtube, history);
  const selectedUpload = ownedUploads.find((item) => item.id === selectedUploadId);
  async function perform(operation: () => Promise<Result<ShortsState>>) {
    setWorking(true);
    setError("");
    try {
      const result = await operation();
      if (result.ok) {
        setState(result.value);
        if (result.value.source?.url !== state?.source?.url) {
          setDraft(result.value.draft);
          setPreviewError(false);
          previewEnd.current = null;
        }
      } else setError(result.error.message);
    } catch {
      setError("The operation could not finish. Your saved work is preserved.");
    } finally {
      setWorking(false);
    }
  }
  const busy = working || hasJob;
  const update = (patch: Partial<Clip>) =>
    setDraft((value) => (value ? { ...value, ...patch } : value));
  return (
    <div className="shorts-content">
      <div className="studio-intro">
        <h2>Turn a long video into your next Short.</h2>
        <p>
          Find strong moments, review the framing, and export a vertical clip.
          AI is optional; your original stays untouched.
        </p>
      </div>
      {(error || state?.error) && (
        <div className="alert" role="alert">
          {error || state?.error}
        </div>
      )}
      {state?.notice && <p role="status">{state.notice}</p>}
      {state?.job && (
        <div className="studio-job" role="status">
          <span>
            {state.job.type}
            {state.job.type === "Exporting Short"
              ? "…"
              : ` · ${Math.round(state.job.progress * 100)}%`}
          </span>
          <button
            className="button secondary"
            disabled={working}
            onClick={() => void perform(() => window.desktop.shorts.cancel())}
          >
            Cancel job
          </button>
        </div>
      )}
      <section className="studio-uploads" aria-label="Your channel videos">
        <h3>Start from one of your YouTube uploads</h3>
        <p>
          Creator Desk only lists uploads from your own connected YouTube channel.
          This is your video library, not a public video search.
        </p>
        {ownedUploads.length ? (
          <>
            <label htmlFor="studio-owned-video">Your uploaded video</label>
            <select
              id="studio-owned-video"
              value={selectedUploadId}
              onChange={(e) => setSelectedUploadId(e.target.value)}
              disabled={busy}
            >
              <option value="">Choose an upload</option>
              {ownedUploads.map((upload) => (
                <option key={upload.id} value={upload.id}>
                  {upload.title} ({upload.id})
                </option>
              ))}
            </select>
            {selectedUpload && (
              <div className="studio-upload-selection" role="status">
                <p><strong>Selected:</strong> {selectedUpload.title}</p>
                <p><strong>Duration:</strong> {selectedUpload.durationSeconds === null
                  ? "Unavailable" : `${Math.round(selectedUpload.durationSeconds)} seconds`}</p>
                <p>
                  To edit this upload, choose your own local copy below. YouTube's
                  read-only APIs do not supply the video file, and Creator Desk will
                  not download, scrape, or record YouTube streams.
                </p>
                <div className="youtube-actions">
                  <button type="button" className="button primary" disabled={busy || !state?.ffmpegReady}
                    onClick={() => void perform(() => window.desktop.shorts.chooseVideo())}>
                    Choose local copy of this upload
                  </button>
                  <button type="button" className="button secondary"
                    onClick={() => {
                      void window.desktop.openYouTubeStudio()
                        .then((result) => { if (!result.ok) setError(result.error.message); })
                        .catch(() => setError("Could not open YouTube Studio."));
                    }}>
                    Open my uploads in YouTube Studio
                  </button>
                </div>
                <p className="field-note">
                  You must confirm the chosen local file is the same video;
                  Creator Desk cannot verify content identity from metadata alone.
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="field-note" role="status">
            {!uploadsLoaded ? "Loading your channel uploads…" :
              !youtube?.connected ? "Connect your own channel in Settings to select its uploads." :
              "No synced uploads are available for this connected channel. Sync channel history in Dashboard."}
          </p>
        )}
      </section>
      <p className="field-note">
        Or use one of your own video files using the
        existing local-file option below.
      </p>
      <div className="youtube-actions">
        {!state?.ffmpegManaged && (
          <button
            className="button primary"
            disabled={busy}
            onClick={() =>
              void perform(() => window.desktop.shorts.setupFFmpeg())
            }
          >
            {state?.ffmpegReady ? "Use app-managed FFmpeg" : "Set up FFmpeg"}
          </button>
        )}
        <button
          className="button secondary"
          disabled={busy}
          onClick={() =>
            void perform(() => window.desktop.shorts.chooseFFmpeg())
          }
        >
          {state?.ffmpegReady
            ? "Change FFmpeg executable"
            : "Choose installed FFmpeg"}
        </button>
        <button
          className="button primary"
          disabled={busy || !state?.ffmpegReady}
          onClick={() =>
            void perform(() => window.desktop.shorts.chooseVideo())
          }
        >
          {state?.source
            ? "Replace video (resets draft)"
            : "Choose source video"}
        </button>
      </div>
      {!state?.ffmpegReady && (
        <p className="field-note">
          Set up FFmpeg downloads a verified build (about 33–69 MB) from
          Jellyfin’s GitHub release into Creator Desk. No administrator access
          or separate system installation is needed. You can also choose an
          existing FFmpeg executable. MP4, MOV, M4V, and WebM sources up to six
          hours / 20 GB are supported.
        </p>
      )}
      {state?.ffmpegManaged && (
        <p className="field-note">
          Using app-managed FFmpeg 8.1.3 (Jellyfin build, GPLv3).
        </p>
      )}
      <button
        className="button secondary"
        onClick={() => {
          void window.desktop.shorts
            .openFFmpegSource()
            .then((result) => {
              if (!result.ok) setError(result.error.message);
            })
            .catch(() => setError("The FFmpeg source page could not open."));
        }}
      >
        FFmpeg source and license
      </button>
      {state?.source && draft && (
        <div className="studio-editor">
          <div className="studio-preview">
            <div className="vertical-video">
              <video
                ref={video}
                key={state.source.url}
                src={state.source.url}
                controls
                preload="metadata"
                style={{
                  objectFit: draft.fit === "crop" ? "cover" : "contain",
                  objectPosition: `${draft.focus * 100}% center`,
                }}
                onError={() => setPreviewError(true)}
                onTimeUpdate={() => {
                  if (
                    video.current &&
                    previewEnd.current !== null &&
                    video.current.currentTime >= previewEnd.current
                  )
                    video.current.pause();
                }}
              />
            </div>
            <button
              className="button secondary"
              onClick={() => {
                if (video.current) {
                  previewEnd.current = draft.end;
                  video.current.currentTime = draft.start;
                  void video.current.play().catch(() => setPreviewError(true));
                }
              }}
            >
              Preview selected clip
            </button>
            {previewError && (
              <p className="field-note">
                This source codec may not preview in the desktop player. FFmpeg
                export can still process supported source files.
              </p>
            )}
            <p className="field-note">
              720 × 1280 export · {state.source.name} ·{" "}
              {state.source.duration.toFixed(1)} seconds
            </p>
          </div>
          <div className="studio-edit-controls">
            <h3>Edit your clip</h3>
            <label>
              Short title
              <input
                value={draft.title}
                maxLength={100}
                disabled={busy}
                onChange={(e) => update({ title: e.target.value })}
              />
            </label>
            <div className="studio-form-grid">
              <label>
                Start (seconds)
                <input
                  type="number"
                  min={0}
                  max={state.source.duration}
                  step={0.1}
                  value={draft.start}
                  disabled={busy}
                  onChange={(e) => update({ start: Number(e.target.value) })}
                />
              </label>
              <label>
                End (seconds)
                <input
                  type="number"
                  min={0}
                  max={state.source.duration}
                  step={0.1}
                  value={draft.end}
                  disabled={busy}
                  onChange={(e) => update({ end: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="field-note">
              {(draft.end - draft.start).toFixed(1)} seconds selected. Export
              supports 1–180 seconds.
            </p>
            {state.cues.length > 0 && <button type="button" className="button secondary" disabled={busy}
              onClick={() => void perform(async () => {
                const result = await window.desktop.shorts.snapClip(draft);
                if (result.ok) setDraft(result.value.draft);
                return result;
              })}>Move to whole sentences</button>}
            <label className="studio-checkbox">
              <input type="checkbox" checked={draft.removePauses} disabled={busy}
                onChange={(e) => update({ removePauses: e.target.checked })} />
              Remove pauses from the export
            </label>
            {draft.removePauses && <p className="field-note">Cuts moments with almost no sound that last longer than
              0.6 seconds, and keeps captions in time. Steady noise, such as an engine, music or wind, is not a pause.
              The preview still plays them, and your original file is not changed.</p>}
            <label>
              Framing
              <select
                value={draft.fit}
                disabled={busy}
                onChange={(e) => update({ fit: e.target.value as Clip["fit"] })}
              >
                <option value="crop">Fill vertical frame</option>
                <option value="blur">Whole video over a blurred background</option>
                <option value="fit">Whole video with black bars</option>
              </select>
            </label>
            {draft.fit === "blur" && <p className="field-note">The preview shows black bars. The export
              fills them with a blurred copy of the video.</p>}
            {draft.fit === "crop" && (
              <label>
                Horizontal focus
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.focus}
                  disabled={busy}
                  onChange={(e) => update({ focus: Number(e.target.value) })}
                />
              </label>
            )}
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={draft.captions}
                disabled={busy || !state.cues.length}
                onChange={(e) => update({ captions: e.target.checked })}
              />
              Burn captions into video (requires FFmpeg subtitle support)
            </label>
            {draft.captions && <label>
              Caption style
              <select value={draft.captionStyle} disabled={busy}
                onChange={(e) => update({ captionStyle: e.target.value as Clip["captionStyle"] })}>
                <option value="lines">Whole lines</option>
                <option value="words">Word by word, highlighted as spoken</option>
              </select>
            </label>}
            {draft.captions && draft.captionStyle === "words" && <p className="field-note">{state.wordTimes
              ? "Uses the word times from your speech provider. Captions you edited are timed by word length."
              : "These captions have no time for each word, so the highlight is estimated from word length. Transcribing with a provider that returns word times is more exact."}</p>}
            <p className="field-note">
              Timed captions also export as an SRT sidecar. Review transcript
              accuracy before publishing.
            </p>
            <div className="youtube-actions">
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void perform(() => window.desktop.shorts.saveDraft(draft))
                }
              >
                Save clip draft
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  void perform(() => window.desktop.shorts.exportClip(draft))
                }
              >
                Export vertical MP4
              </button>
            </div>
          </div>
        </div>
      )}
      {state?.source && (
        <section className="studio-transcript">
          <h3>Transcript and AI suggestions</h3>
          <p>
            Import timed captions, or send audio to your selected speech
            provider. Then ask your selected model to find clips.
          </p>
          <div className="youtube-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() =>
                void perform(() => window.desktop.shorts.importTranscript())
              }
            >
              Import SRT / VTT
            </button>
            <button
              className="button secondary"
              disabled={busy || !state.providers.speech?.config.allowed}
              onClick={() =>
                void perform(() => window.desktop.shorts.transcribe())
              }
            >
              Transcribe audio with selected AI
            </button>
            <button
              className="button primary"
              disabled={
                busy ||
                !state.cues.length ||
                !state.providers.clips?.config.allowed
              }
              onClick={() =>
                void perform(() => window.desktop.shorts.suggest())
              }
            >
              Suggest clips with selected AI
            </button>
          </div>
          <p className="field-note">
            {state.cues.length} timed cues. Speech destination:{" "}
            {state.providers.speech?.config.baseURL ?? "none"}. Transcript
            destination: {state.providers.clips?.config.baseURL ?? "none"}.
          </p>
          {state.cues.length > 0 && (
            <TranscriptPanel
              key={state.source.url}
              cues={state.cues}
              source={state.source}
              disabled={busy}
              onSaved={(value) => {
                setState(value);
                setError("");
              }}
              onPlay={(cue) => {
                if (video.current) {
                  previewEnd.current = cue.end;
                  video.current.currentTime = cue.start;
                  void video.current.play().catch(() => setPreviewError(true));
                }
              }}
              onBoundary={(boundary, time) => {
                if (draft) {
                  try {
                    update(
                      selectClipBoundary(
                        draft,
                        boundary,
                        time,
                        state.source!.duration,
                      ),
                    );
                    setError("");
                  } catch (error) {
                    setError(
                      error instanceof Error
                        ? error.message
                        : "Choose a valid clip boundary.",
                    );
                  }
                }
              }}
            />
          )}
          {state.suggestions.map((suggestion, i) => (
            <article className="clip-suggestion" key={i}>
              <div>
                <h4>{suggestion.title}</h4>
                <p>
                  {suggestion.start.toFixed(1)}–{suggestion.end.toFixed(1)}s ·{" "}
                  {suggestion.reason}
                </p>
              </div>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setDraft(suggestion);
                  void perform(() =>
                    window.desktop.shorts.saveDraft(suggestion),
                  );
                }}
              >
                Use suggestion {i + 1}
              </button>
            </article>
          ))}
        </section>
      )}
      <section className="studio-providers">
        <h3>Choose your AI and its access</h3>
        <p>
          Models already on this computer are listed first. Online providers need your
          own key. Speech needs a transcription service that returns timed segments.
          Nothing is sent until you choose a provider and allow it.
        </p>
        {(["clips", "speech"] as const).map((purpose) => (
          <AIProvider
            key={`${purpose}:${state?.providers[purpose]?.config.baseURL ?? ""}:${state?.providers[purpose]?.config.model ?? ""}:${state?.providers[purpose]?.config.allowed ?? false}`}
            purpose={purpose}
            status={state?.providers[purpose]}
            disabled={busy}
            perform={perform}
          />
        ))}
      </section>
      <p className="field-note">
        Shorts drafts are saved per channel. Source videos, transcripts, and
        Shorts drafts are outside current database backups; keep your source and
        exported files separately. AI keys are excluded from backups.
      </p>
    </div>
  );
}
