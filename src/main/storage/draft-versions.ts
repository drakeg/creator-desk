import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { CoreError } from "../../shared/contracts";
import {
  draftVersion, MAX_VERSIONS_PER_VIDEO, MAX_VERSIONS_PER_WORKSPACE,
  type DraftVersion, type RemoveDraftVersionInput, type SaveDraftVersionInput,
} from "../../shared/draft-versions";
import type { SavedOptimizationDraftRequest } from "../../shared/optimization";
import type { Store } from "./store";

const PREFIX = "draft-version:";
const KEY = /^draft-version:([a-f0-9-]{36}):([a-zA-Z0-9_-]{11}):([a-f0-9-]{36})$/;
const invalid = () => new CoreError("INVALID_BACKUP", "A saved draft version is invalid.");
function read(db: DatabaseSync, prefix: string) {
  return db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=? ORDER BY key")
    .all(prefix.length, prefix).map(row => {
      const match = KEY.exec(String(row.key));
      let decoded: unknown;
      try { decoded = JSON.parse(String(row.value)); } catch { throw invalid(); }
      const version = draftVersion.safeParse(decoded);
      if (!match || !version.success || version.data.id !== match[3]) throw invalid();
      return { workspaceId: match[1]!, videoId: match[2]!, version: version.data };
    });
}
export function validateDraftVersions(db: DatabaseSync, workspaces: { id: string }[]) {
  const counts = new Map<string, number>();
  const count = (key: string, limit: number) => {
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (counts.get(key)! > limit) throw invalid();
  };
  for (const { workspaceId, videoId } of read(db, PREFIX)) {
    if (!workspaces.some(workspace => workspace.id === workspaceId)) throw invalid();
    count(workspaceId, MAX_VERSIONS_PER_WORKSPACE);
    count(`${workspaceId}:${videoId}`, MAX_VERSIONS_PER_VIDEO);
  }
}
/** Named local copies of a draft, so wording can be compared before anything is approved. */
export class DraftVersions {
  constructor(private readonly store: Store) {}
  private prefix(videoId = ""): string {
    const workspaceId = this.store.state().selectedWorkspaceId;
    if (!workspaceId) throw new CoreError("NOT_FOUND", "Choose a channel workspace first.");
    return `${PREFIX}${workspaceId}:${videoId && `${videoId}:`}`;
  }
  list({ videoId, channelId }: SavedOptimizationDraftRequest): DraftVersion[] {
    return read(this.store.db, this.prefix(videoId)).map(item => item.version)
      .filter(version => version.channelId === channelId)
      .sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.id.localeCompare(b.id));
  }
  /** Every saved version for a channel, whichever video it belongs to. */
  all(channelId: string): DraftVersion[] {
    return read(this.store.db, this.prefix()).map(item => item.version).filter(version => version.channelId === channelId);
  }
  save({ videoId, channelId, name, draft }: SaveDraftVersionInput): DraftVersion[] {
    return this.store.transaction(() => {
      const saved = read(this.store.db, this.prefix(videoId)).map(item => item.version);
      if (saved.length >= MAX_VERSIONS_PER_VIDEO)
        throw new CoreError("INVALID_INPUT", `This video has ${MAX_VERSIONS_PER_VIDEO} saved versions. Remove one first.`);
      if (read(this.store.db, this.prefix()).length >= MAX_VERSIONS_PER_WORKSPACE)
        throw new CoreError("INVALID_INPUT", `This channel has ${MAX_VERSIONS_PER_WORKSPACE} saved versions. Remove some you no longer need.`);
      if (saved.some(version => version.name.toLowerCase() === name.toLowerCase()))
        throw new CoreError("INVALID_INPUT", "This video already has a version with that name.");
      const version = draftVersion.parse({
        channelId, name, draft, id: randomUUID(), savedAt: new Date().toISOString(),
      });
      const value = JSON.stringify(version);
      // Settings rows over 10,000 characters are rejected when the database opens.
      if (value.length > 9500)
        throw new CoreError("INVALID_INPUT", "This draft is too large to save as a version.");
      this.store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)")
        .run(`${this.prefix(videoId)}${version.id}`, value);
      return this.list({ videoId, channelId });
    });
  }
  remove({ videoId, channelId, id }: RemoveDraftVersionInput): DraftVersion[] {
    this.store.transaction(() =>
      this.store.db.prepare("DELETE FROM settings WHERE key=?").run(`${this.prefix(videoId)}${id}`));
    return this.list({ videoId, channelId });
  }
}
