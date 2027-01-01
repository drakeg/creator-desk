import { useEffect, useState } from "react";
import { AI_PRESETS, fitsTask, presetFor, taskOf, type LocalAi } from "../shared/ai-providers";
import type { AiPurpose, AiStatus, ShortsState } from "../shared/shorts";
import type { Result } from "../shared/contracts";
const PURPOSES: Record<AiPurpose, { title: string; permission: string }> = {
  clips: {
    title: "Clip suggestions",
    permission: "Allow this provider to read the transcript when I request clip suggestions.",
  },
  speech: {
    title: "Speech transcription",
    permission: "Allow this provider to receive extracted audio when I request transcription.",
  },
  replies: {
    title: "Reply drafts",
    permission: "Allow this provider to read a comment, its replies and the video title when I request a draft for it.",
  },
  metadata: {
    title: "Video suggestions",
    permission: "Allow this provider to read a video's title, description and tags, up to 10 of my other titles, and any transcript I add, when I request suggestions.",
  },
};
export function AIProvider({
  purpose,
  status,
  disabled,
  perform,
}: {
  purpose: AiPurpose;
  status?: AiStatus;
  disabled: boolean;
  perform: (operation: () => Promise<Result<ShortsState>>) => Promise<void>;
}) {
  const [kind, setKind] = useState(
    status?.config.kind ?? (purpose !== "speech" ? "ollama" : "compatible"),
  );
  const [baseURL, setURL] = useState(
    status?.config.baseURL ??
      (purpose !== "speech"
        ? "http://localhost:11434"
        : "http://localhost:8080/v1"),
  );
  const [model, setModel] = useState(status?.config.model ?? "");
  const [key, setKey] = useState("");
  const [allowed, setAllowed] = useState(status?.config.allowed ?? false);
  const [context, setContext] = useState(status?.config.contextChars ?? 10000);
  const [models, setModels] = useState("");
  const [offered, setOffered] = useState<string[]>([]);
  const [found, setFound] = useState<LocalAi[] | null>(null);
  const [open, setOpen] = useState(!status);
  const [scan, setScan] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const show = (value: LocalAi[]) => { if (active) setFound(value); };
    void window.desktop.shorts.findLocalAI()
      .then((result) => show(result.ok ? result.value : []))
      .catch(() => show([]));
    return () => { active = false; };
  }, [open, scan]);
  const task = taskOf(purpose);
  const presets = AI_PRESETS.filter((item) => item.tasks.includes(task));
  const preset = presetFor(kind, baseURL);
  const installed = (found ?? []).flatMap((item) => {
    const source = presets.find(({ id }) => id === item.presetId);
    return source ? item.models.filter(({ name }) => fitsTask(name, task))
      .map(({ name, online }) => ({ source, name, online })) : [];
  });
  const notes = (found ?? []).flatMap(({ presetId, state }) => {
    const source = presets.find(({ id }) => id === presetId);
    return !source || state === "ready" ? [] : [state === "closed"
      ? `${source.name} is installed, but its server is off. Start it, then scan again.`
      : `${source.name} is running and needs its API key. Choose it below and enter the key.`];
  });
  const current = installed.findIndex(({ source, name }) => source.id === preset?.id && name === model);
  const chosen = installed[current];
  const choose = (value: string) => {
    const [group, id] = value.split(":", 2);
    const item = group === "found" ? installed[Number(id)] : undefined;
    const next = item?.source ?? presets.find((entry) => entry.id === id);
    setOffered([]);
    setModels("");
    if (!next) {
      setKind("compatible");
      setURL("");
      setModel("");
      return;
    }
    setKind(next.kind);
    setURL(next.baseURL);
    setModel(item?.name ?? (task === "speech" ? next.modelHint ?? "" : ""));
  };
  const [testing, setTesting] = useState(false);
  const { title, permission } = PURPOSES[purpose];
  return (
    <details className="ai-provider" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {title}
        {status ? ` · ${status.config.model}` : " · Not configured"}
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void perform(() =>
            window.desktop.shorts.saveAI({
              config: {
                purpose,
                kind,
                baseURL,
                model,
                allowed,
                contextChars: context,
              },
              apiKey: key,
            }),
          ).then(() => setKey(""));
        }}
      >
        <div className="studio-form-grid">
          <div className="ai-provider-choice">
          <label>
            Provider
            <select
              value={current >= 0 ? `found:${current}` : `preset:${preset && presets.includes(preset) ? preset.id : "other"}`}
              disabled={disabled}
              onChange={(e) => choose(e.target.value)}
            >
              {installed.length > 0 && <optgroup label="Installed models">
                {installed.map(({ source, name, online }, i) => <option value={`found:${i}`} key={`${source.id}:${name}`}>
                  {name} · {source.name}{online ? " (runs online)" : ""}</option>)}
              </optgroup>}
              {(["local", "online"] as const).map((where) => <optgroup key={where}
                label={where === "local" ? "On this computer" : "Online, with your own key"}>
                {presets.filter((item) => item.where === where).map((item) =>
                  <option value={`preset:${item.id}`} key={item.id}>{item.name}</option>)}
              </optgroup>)}
              <optgroup label="Anything else">
                <option value="preset:other">Other OpenAI-compatible address</option>
              </optgroup>
            </select>
          </label>
            <small>{found === null ? "Looking for models on this computer…"
              : installed.length ? `${installed.length} installed ${installed.length === 1 ? "model" : "models"} found.`
              : task === "speech" ? "No speech models found running on this computer."
              : "No models found running on this computer."}{" "}
              <button type="button" className="text-button" disabled={disabled || found === null}
                onClick={() => { setFound(null); setScan((count) => count + 1); }}>Scan again</button></small>
            {notes.map((note) => <small key={note}>{note}</small>)}
          </div>
          <label>
            Base URL
            <input
              type="url"
              required
              value={baseURL}
              disabled={disabled}
              onChange={(e) => setURL(e.target.value)}
            />
          </label>
          <label>
            Model
            <input
              required
              list={offered.length ? `models-${purpose}` : undefined}
              value={model}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => setModel(e.target.value)}
              placeholder={
                purpose !== "speech"
                  ? preset?.where === "online" ? "The provider's model name" : "Your installed model name"
                  : "A model supporting verbose_json timestamps"
              }
            />
            {offered.length > 0 && <datalist id={`models-${purpose}`}>
              {offered.map((name) => <option value={name} key={name} />)}
            </datalist>}
          </label>
          <label>
            API key{preset?.where === "online" ? "" : " (optional)"}
            <input
              type="password"
              autoComplete="off"
              value={key}
              maxLength={4000}
              disabled={disabled}
              onChange={(e) => setKey(e.target.value)}
            />
            <small>
              {status?.hasKey
                ? "A key is saved. Enter it again when saving; blank removes it."
                : preset?.keys ? `Create a key at ${preset.keys}. It is stored encrypted on this computer.`
                : "Leave blank for an unauthenticated local server."}
            </small>
          </label>
          {(purpose === "clips" || purpose === "metadata") && (
            <label>
              {purpose === "clips" ? "Transcript characters per request" : "Characters per request"}
              <input
                type="number"
                min={2000}
                max={24000}
                value={context}
                disabled={disabled}
                onChange={(e) => setContext(Number(e.target.value))}
              />
            </label>
          )}
        </div>
        <label className="studio-checkbox">
          <input
            type="checkbox"
            checked={allowed}
            disabled={disabled}
            onChange={(e) => setAllowed(e.target.checked)}
          />
          {permission}
        </label>
        {(preset?.where === "online" || chosen?.online) && <p className="field-note" role="note">
          {chosen?.online ? "This model is listed by Ollama but runs on its servers" : `${preset!.name} runs online`}, so the data
          described above leaves this computer, and the provider may charge you.
        </p>}
        <p className="field-note">
          Only the data described above is shared, when you click the
          corresponding action. This does not grant file browsing, computer
          control, or publishing access. API usage may incur provider charges.
          Ollama text models do not transcribe audio; import captions or
          configure a speech endpoint separately.
        </p>
        <div className="youtube-actions">
          <button className="button secondary" disabled={disabled}>
            Save {title.toLowerCase()} provider
          </button>
          {status && (
            <>
              <button
                type="button"
                className="button secondary"
                disabled={disabled || testing}
                onClick={() => {
                  setTesting(true);
                  void window.desktop.shorts
                    .testAI({ purpose })
                    .then((result) => {
                      setOffered(result.ok ? result.value : []);
                      setModels(
                        result.ok
                          ? `Available models: ${result.value.slice(0, 100).join(", ") || "none reported"}${
                            result.value.length > 100 ? `, and ${result.value.length - 100} more. Type in Model to search them all.` : ""}`
                          : result.error.message,
                      );
                    })
                    .catch(() => setModels("Connection test failed."))
                    .finally(() => setTesting(false));
                }}
              >
                Test saved connection
              </button>
              <button
                type="button"
                className="text-button"
                disabled={disabled}
                onClick={() =>
                  void perform(() =>
                    window.desktop.shorts.removeAI({ purpose }),
                  )
                }
              >
                Disconnect {title.toLowerCase()}
              </button>
            </>
          )}
        </div>
        {models && (
          <p role="status" className="field-note">
            {models}
          </p>
        )}
      </form>
    </details>
  );
}
