import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { CoreError } from "../../shared/contracts";
import {
  ideaDraft, ideaRecord, MAX_IDEAS_PER_WORKSPACE, MAX_IDEA_CHARACTERS,
  type IdeaRecord, type SaveIdeaInput,
} from "../../shared/ideas";
import type { Store } from "./store";

const keyOf = (workspace: string, id: string) => `idea:${workspace}:${id}`;
const invalid = () => new CoreError("INVALID_BACKUP", "A saved project idea is invalid.");
function readIdeas(db: DatabaseSync, workspaceId?: string): IdeaRecord[] {
  return db.prepare("SELECT key,value FROM settings WHERE key LIKE ? ORDER BY key")
    .all(`idea:${workspaceId ?? ""}%`).map((row) => {
      let decoded: unknown;
      try { decoded = JSON.parse(String(row.value)); } catch { throw invalid(); }
      const parsed = ideaRecord.safeParse(decoded);
      if (!parsed.success || row.key !== keyOf(parsed.data.workspaceId, parsed.data.id)) throw invalid();
      return parsed.data;
    });
}
export function validateIdeas(db: DatabaseSync, workspaces: { id: string }[]) {
  const counts = new Map(workspaces.map((workspace) => [workspace.id, 0]));
  for (const idea of readIdeas(db)) {
    const count = counts.get(idea.workspaceId);
    if (count === undefined || count >= MAX_IDEAS_PER_WORKSPACE) throw invalid();
    counts.set(idea.workspaceId, count + 1);
  }
}
export class Ideas {
  constructor(private readonly store: Store) {}
  private workspace(): string {
    const id = this.store.state().selectedWorkspaceId;
    if (!id) throw new CoreError("INVALID_INPUT", "Select a channel workspace first.");
    return id;
  }
  list(): IdeaRecord[] {
    return readIdeas(this.store.db, this.workspace())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }
  save(input: SaveIdeaInput): IdeaRecord[] {
    const workspaceId = this.workspace();
    const value = ideaDraft.parse(input.value);
    const saved = this.list();
    const old = saved.find((idea) => idea.id === input.id);
    if (input.id && !old) throw new CoreError("NOT_FOUND", "That idea does not belong to this channel.");
    if (!old && saved.length >= MAX_IDEAS_PER_WORKSPACE)
      throw new CoreError("INVALID_INPUT", `This channel has reached its ${MAX_IDEAS_PER_WORKSPACE}-idea limit. Remove an old idea first.`);
    const now = new Date().toISOString();
    const idea = ideaRecord.parse({
      ...value, id: old?.id ?? randomUUID(), workspaceId, createdAt: old?.createdAt ?? now, updatedAt: now,
    });
    const encoded = JSON.stringify(idea);
    if (encoded.length > MAX_IDEA_CHARACTERS)
      throw new CoreError("INVALID_INPUT", "This idea is too long to save. Shorten the notes or checklist.");
    this.store.transaction(() => this.store.db.prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(keyOf(workspaceId, idea.id), encoded));
    return this.list();
  }
  remove({ id }: { id: string }): IdeaRecord[] {
    const key = keyOf(this.workspace(), id);
    const result = this.store.transaction(() =>
      this.store.db.prepare("DELETE FROM settings WHERE key=?").run(key));
    if (!result.changes) throw new CoreError("NOT_FOUND", "That idea does not belong to this channel.");
    return this.list();
  }
}
