import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import {
  agentName, agentScope, AGENT_YOUTUBE_READS_PER_DAY, MAX_AGENT_KEYS,
  type AgentActivity, type AgentKey, type CreateAgentKeyInput,
} from "../../shared/agents";
import { atomicWrite, openRegularFile } from "../storage/files";

const MAX_ACTIVITY = 500;
const MAX_BYTES = 2_000_000;
const record = z.object({
  enabled: z.boolean(),
  keys: z.array(z.object({
    id: z.uuid(), name: agentName, scope: agentScope, hash: z.string().regex(/^[a-f0-9]{64}$/),
    workspaceId: z.uuid(), channel: z.string().max(80),
    createdAt: z.iso.datetime(), lastUsedAt: z.iso.datetime().nullable(),
  }).strict()).max(MAX_AGENT_KEYS),
  activity: z.array(z.object({
    at: z.iso.datetime(), agent: z.string().max(30), action: z.string().max(60),
    ok: z.boolean(), detail: z.string().max(200),
  }).strict()).max(MAX_ACTIVITY),
  youtube: z.object({ date: z.string().max(10), count: z.number().int().nonnegative() }).strict(),
}).strict();
type Saved = z.infer<typeof record>;
const empty = (): Saved => ({ enabled: false, keys: [], activity: [], youtube: { date: "", count: 0 } });
const hash = (key: string) => createHash("sha256").update(key).digest("hex");

/** Keys and their activity, kept beside the database and out of backups, so restoring an
 * old backup can never bring a revoked key back. Only a hash of each key is stored. */
export class AgentAccess {
  private readonly path: string;
  private saved: Saved;
  constructor(root: string, private now: () => Date = () => new Date()) {
    this.path = join(root, "agent-access.json");
    this.saved = this.read();
  }
  private read(): Saved {
    if (!existsSync(this.path)) return empty();
    try {
      const fd = openRegularFile(this.path, MAX_BYTES);
      try { return record.parse(JSON.parse(readFileSync(fd, "utf8"))); } finally { closeSync(fd); }
    } catch {
      // A damaged file must not open access or stop the app. Access stays off.
      return empty();
    }
  }
  private write(change: Partial<Saved>) {
    const next = record.parse({ ...this.saved, ...change });
    atomicWrite(this.path, JSON.stringify(next));
    this.saved = next;
  }
  get enabled() { return this.saved.enabled; }
  keys(): AgentKey[] {
    return this.saved.keys.map(({ hash: secret, ...key }) => { void secret; return key; });
  }
  activity(): AgentActivity[] { return [...this.saved.activity].reverse(); }
  private entry(agent: string, action: string, ok: boolean, detail: string) {
    return [...this.saved.activity, { at: this.now().toISOString(), agent, action, ok, detail: detail.slice(0, 200) }]
      .slice(-MAX_ACTIVITY);
  }
  setEnabled(enabled: boolean) {
    if (enabled === this.saved.enabled) return;
    this.write({ enabled, activity: this.entry("You", enabled ? "Turned access on" : "Turned access off", true, "") });
  }
  create({ name, scope }: CreateAgentKeyInput, workspace: { id: string; name: string }): string {
    if (this.saved.keys.length >= MAX_AGENT_KEYS)
      throw new CoreError("INVALID_INPUT", `You can have up to ${MAX_AGENT_KEYS} keys. Remove one first.`);
    if (this.saved.keys.some(key => key.name.toLowerCase() === name.toLowerCase()))
      throw new CoreError("INVALID_INPUT", "Another key has that name. Give each agent its own name.");
    const key = `cdk_${randomBytes(32).toString("base64url")}`;
    this.write({
      keys: [...this.saved.keys, {
        id: randomUUID(), name, scope, hash: hash(key), workspaceId: workspace.id, channel: workspace.name,
        createdAt: this.now().toISOString(), lastUsedAt: null,
      }],
      activity: this.entry("You", "Created a key", true, `${name}: ${scope === "read" ? "read only" : "read and suggest"}, ${workspace.name}`),
    });
    return key;
  }
  remove(id: string) {
    const key = this.saved.keys.find(item => item.id === id);
    if (!key) throw new CoreError("NOT_FOUND", "That key no longer exists.");
    this.write({
      keys: this.saved.keys.filter(item => item.id !== id),
      activity: this.entry("You", "Removed a key", true, key.name),
    });
  }
  find(key: string): AgentKey | null {
    const given = Buffer.from(hash(key), "hex");
    const match = this.saved.keys.find(item => timingSafeEqual(Buffer.from(item.hash, "hex"), given));
    return match ? this.keys().find(item => item.id === match.id)! : null;
  }
  log(key: AgentKey, action: string, ok: boolean, detail: string) {
    const at = this.now().toISOString();
    this.write({
      keys: this.saved.keys.map(item => item.id === key.id ? { ...item, lastUsedAt: at } : item),
      activity: this.entry(key.name, action, ok, detail),
    });
  }
  private today() { return this.now().toISOString().slice(0, 10); }
  youtubeReadsLeft(): number {
    const { date, count } = this.saved.youtube;
    return Math.max(0, AGENT_YOUTUBE_READS_PER_DAY - (date === this.today() ? count : 0));
  }
  /** Counted before the request: a failed one can still use Google quota. */
  useYouTube() {
    const left = this.youtubeReadsLeft();
    if (!left) throw new CoreError("INVALID_INPUT",
      `Agents have used today's ${AGENT_YOUTUBE_READS_PER_DAY} YouTube lookups. They reset at midnight UTC. Saved data is still available.`);
    this.write({ youtube: { date: this.today(), count: AGENT_YOUTUBE_READS_PER_DAY - left + 1 } });
  }
}
