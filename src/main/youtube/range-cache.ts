import type { DatabaseSync } from "node:sqlite";
import type { z } from "zod";
import type { AudienceQuery } from "../../shared/audience";
import { CoreError } from "../../shared/contracts";
import type { Store } from "../storage/store";

export const MAX_RANGES = 12;
/** Settings rows are rejected above 10,000 characters. */
export const MAX_RANGE_CHARACTERS = 9900;
interface RangeRecord { workspaceId: string; query: AudienceQuery; fetchedAt: string }

/** Saved analytics for a channel and date range. Keeps the most recently refreshed ranges per workspace. */
export class RangeCache<T extends RangeRecord> {
  constructor(private readonly name: string, private readonly schema: z.ZodType<T>) {}
  private key(workspaceId: string, { channelId, startDate, endDate }: AudienceQuery) {
    return `${this.name}:${workspaceId}:${channelId}:${startDate}:${endDate}`;
  }
  private rows(db: DatabaseSync, prefix: string): { key: string; record: T }[] {
    return db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=? ORDER BY key")
      .all(prefix.length, prefix).map((row) => {
        const key = String(row.key);
        let decoded: unknown;
        try { decoded = JSON.parse(String(row.value)); } catch { decoded = null; }
        const parsed = this.schema.safeParse(decoded);
        if (!parsed.success || this.key(parsed.data.workspaceId, parsed.data.query) !== key) throw this.invalid();
        return { key, record: parsed.data };
      });
  }
  private invalid() {
    return new CoreError("INVALID_BACKUP", `Saved ${this.name} history is invalid.`);
  }
  validate(db: DatabaseSync, workspaces: { id: string }[]) {
    const counts = new Map(workspaces.map((workspace) => [workspace.id, 0]));
    for (const { record } of this.rows(db, `${this.name}:`)) {
      const count = counts.get(record.workspaceId);
      if (count === undefined || count >= MAX_RANGES) throw this.invalid();
      counts.set(record.workspaceId, count + 1);
    }
  }
  read(store: Store, workspaceId: string, query: AudienceQuery): T | null {
    return this.rows(store.db, this.key(workspaceId, query))[0]?.record ?? null;
  }
  latest(store: Store, workspaceId: string, channelId: string): T | null {
    return this.rows(store.db, `${this.name}:${workspaceId}:${channelId}:`).map((row) => row.record)
      .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0] ?? null;
  }
  save(store: Store, input: T): T {
    const record = this.schema.parse(input);
    const value = JSON.stringify(record);
    if (value.length > MAX_RANGE_CHARACTERS)
      throw new CoreError("STORAGE_UNAVAILABLE", `This ${this.name} report is too large to save. Your saved history is unchanged.`);
    store.transaction(() => {
      const key = this.key(record.workspaceId, record.query);
      const older = this.rows(store.db, `${this.name}:${record.workspaceId}:`)
        .filter((item) => item.key !== key)
        .sort((a, b) => b.record.fetchedAt.localeCompare(a.record.fetchedAt));
      for (const item of older.slice(MAX_RANGES - 1))
        store.db.prepare("DELETE FROM settings WHERE key=?").run(item.key);
      store.db.prepare(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(key, value);
    });
    return record;
  }
}
