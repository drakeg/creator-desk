import { useState } from "react";
import { MAX_THUMBNAILS, thumbnailIssues, type ThumbnailFile } from "../shared/thumbnails";

type Candidate = ThumbnailFile & { key: number };
let nextKey = 0;

/** See thumbnails at the sizes viewers do. Images stay in memory until the app closes this video. */
export function ThumbnailCompare({ title, current }: { title: string; current: string | undefined }) {
  const [files, setFiles] = useState<Candidate[]>([]);
  const [sizes, setSizes] = useState<Record<number, { width: number; height: number }>>({});
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose() {
    setBusy(true); setError("");
    try {
      const r = await window.desktop.chooseThumbnails();
      if (!r.ok) setError(r.error.message);
      else if (r.value) setFiles(r.value.map(file => ({ ...file, key: nextKey++ })));
    } catch { setError("Those images could not be opened."); }
    finally { setBusy(false); }
  }
  const options = [
    ...(current ? [{ key: -1, name: "On YouTube now", dataUrl: current }] : []), ...files,
  ];
  return <details className="thumbnail-compare">
    <summary>Compare thumbnails</summary>
    <p className="field-note">Choose up to {MAX_THUMBNAILS} JPG or PNG images to see beside your current thumbnail with your draft title.
      They are not saved or uploaded. Set the one you want in YouTube Studio.</p>
    <div className="youtube-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => void choose()}>
        {busy ? "Opening…" : files.length ? "Choose different images" : "Choose images"}</button>
      {!!files.length && <label className="field-note"><input type="checkbox" checked={dark}
        onChange={e => setDark(e.target.checked)}/> Dark background</label>}
      {!!files.length && <button type="button" className="button secondary" onClick={() => {
        void window.desktop.openYouTubeStudio().then(r => { if (!r.ok) setError(r.error.message); })
          .catch(() => setError("YouTube Studio could not be opened."));
      }}>Open YouTube Studio</button>}
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {!!files.length && <ul className={`thumbnail-options${dark ? " on-dark" : ""}`} aria-label="Thumbnail options">
      {options.map(option => {
        const size = sizes[option.key];
        const issues = size && "bytes" in option ? thumbnailIssues({ ...size, bytes: option.bytes }) : [];
        return <li key={option.key}>
          <p className="thumbnail-name">{option.name}</p>
          <div className="thumbnail-frame large"><img src={option.dataUrl} alt={`${option.name}, large`}
            onLoad={e => {
              const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
              setSizes(all => ({ ...all, [option.key]: { width, height } }));
            }} onError={() => {
              setFiles(all => all.filter(file => file.key !== option.key));
              setError(`${option.name} could not be displayed.`);
            }}/><span aria-hidden="true">12:34</span></div>
          <p className="thumbnail-title">{title}</p>
          <div className="thumbnail-small">
            <div className="thumbnail-frame"><img src={option.dataUrl} alt={`${option.name}, small`}/>
              <span aria-hidden="true">12:34</span></div>
            <p className="thumbnail-title">{title}</p>
          </div>
          {issues.map(issue => <p key={issue} className="thumbnail-issue">{issue}</p>)}
        </li>;
      })}
    </ul>}
    {!!files.length && <p className="field-note">The 12:34 label marks where YouTube covers the image with the video length.</p>}
  </details>;
}
