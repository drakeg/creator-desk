import { useEffect, useState } from "react";
import type { AgentAccessState, AgentScope } from "../shared/agents";
import type { Result } from "../shared/contracts";

const SCOPES: Record<AgentScope, string> = { read: "Read only", suggest: "Read and suggest" };
const when = (value: string | null) => value ? new Date(value).toLocaleString() : "never";

/** Named keys for the creator's own AI agents. Off until turned on here. */
export function AgentAccess({ channel }: { channel: string }) {
  const [state, setState] = useState<AgentAccessState | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<AgentScope>("read");
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    let active = true;
    const load = () => void window.desktop.getAgentAccess()
      .then(r => { if (active && r.ok) setState(r.value); }).catch(() => {});
    load();
    const timer = setInterval(load, 10_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  async function run<T>(operation: () => Promise<Result<T>>, done: (value: T) => void) {
    setBusy(true); setError(""); setCopied("");
    try {
      const r = await operation();
      if (r.ok) done(r.value);
      else setError(r.error.message);
    } catch { setError("Agent access could not be changed."); }
    finally { setBusy(false); }
  }
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(`${what} copied.`); }
    catch { setCopied("Could not copy. Select the text instead."); }
  }
  if (!state) return null;
  return <section className="settings-section" aria-label="AI agents">
    <div className="section-label">
      <span className="section-number">04</span>
      <div><h2>AI agents</h2><p>Let Paperclip or another assistant on this computer work with your channel data.</p></div>
    </div>
    <div className="settings-body">
      <label className="studio-checkbox"><input type="checkbox" checked={state.enabled} disabled={busy}
        onChange={e => void run(() => window.desktop.setAgentAccess({ enabled: e.target.checked }), setState)}/>
        Allow agents on this computer to connect with a key</label>
      <p className="field-note">Agents can read saved figures, comments without viewer names, and watched channels. With “Read and suggest”
        they can also leave drafts and ideas for you. They cannot publish, reply, delete or change settings. What an agent reads is
        handled by whichever AI model it uses.</p>
      {state.error && <p className="alert" role="alert">{state.error}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {state.enabled && <>
        {state.running && <p>Running at <code>{state.address}/mcp</code> while Creator Desk is open.{" "}
          {state.youtubeReadsLeft} YouTube lookups left for agents today.</p>}
        <form className="agent-form" onSubmit={e => {
          e.preventDefault();
          void run(() => window.desktop.createAgentKey({ name, scope }), value => {
            setState(value.state); setCreated({ name, key: value.key }); setName("");
          });
        }}>
          <label>Agent name<input value={name} maxLength={30} required placeholder="One key per agent, such as Priya"
            disabled={busy} onChange={e => setName(e.target.value)}/></label>
          <label>Allowed to<select value={scope} disabled={busy} onChange={e => setScope(e.target.value as AgentScope)}>
            <option value="read">{SCOPES.read}</option><option value="suggest">{SCOPES.suggest}</option></select></label>
          <button className="button primary" disabled={busy || !name.trim()}>Create key for {channel}</button>
        </form>
        {created && <div className="agent-key" role="status">
          <p><strong>Key for {created.name}.</strong> Copy it now. It is not shown again.</p>
          <code>{created.key}</code>
          <div className="youtube-actions">
            <button type="button" className="button secondary" onClick={() => void copy(created.key, "Key")}>Copy key</button>
            <button type="button" className="button secondary" onClick={() => void copy(JSON.stringify({ mcpServers: { "creator-desk": {
              type: "http", url: `${state.address}/mcp`, headers: { Authorization: `Bearer ${created.key}` },
            } } }, null, 2), "MCP setup")}>Copy MCP setup</button>
            <button type="button" className="text-button" onClick={() => { setCreated(null); setCopied(""); }}>Done</button>
          </div>
          {copied && <p>{copied}</p>}
        </div>}
      </>}
      {state.keys.length > 0 && <ul className="suggestion-list" aria-label="Agents with access">
        {state.keys.map(key => <li key={key.id}>
          <div><strong>{key.name}</strong><p>{SCOPES[key.scope]} · {key.channel} · created {when(key.createdAt)} · last used {when(key.lastUsedAt)}</p></div>
          <button type="button" className="button secondary" disabled={busy} aria-label={`Remove key for ${key.name}`}
            onClick={() => void run(() => window.desktop.removeAgentKey({ id: key.id }), setState)}>Remove</button>
        </li>)}
      </ul>}
      {state.activity.length > 0 && <details><summary>Activity · {state.activity.length} entries</summary>
        <div className="agent-activity"><table>
          <thead><tr><th>Time</th><th>Who</th><th>What</th><th>Result</th></tr></thead>
          <tbody>{state.activity.slice(0, 100).map((item, i) => <tr key={`${item.at}-${i}`}>
            <td>{when(item.at)}</td><td>{item.agent}</td><td>{item.action}</td>
            <td>{item.ok ? item.detail || "Done" : `Refused: ${item.detail}`}</td></tr>)}</tbody>
        </table></div>
        <p className="field-note">The last 500 entries are kept on this computer, newest 100 shown.</p>
      </details>}
    </div>
  </section>;
}
