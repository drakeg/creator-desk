import { z } from "zod";
import { CoreError } from "../../shared/contracts";
import { SEARCHES_PER_DAY } from "../../shared/research";
import type { Store } from "../storage/store";

const keyOf = (workspaceId: string) => `research-quota:${workspaceId}`;
const today = (now: Date) => now.toISOString().slice(0, 10);
/** Searches are the scarcest part of YouTube's daily allowance, so everything that searches shares one count. */
export function searchesLeft(store: Store, workspaceId: string, now = new Date()): number {
  const saved = z.object({ date: z.string(), count: z.number().int().nonnegative() })
    .safeParse(store.setting<unknown>(keyOf(workspaceId), null));
  return SEARCHES_PER_DAY - (saved.success && saved.data.date === today(now) ? Math.min(saved.data.count, SEARCHES_PER_DAY) : 0);
}
/** Counts a search before it is sent: a failed one can still use Google's quota. */
export function reserveSearch(store: Store, workspaceId: string, now = new Date()): void {
  store.transaction(() => {
    const left = searchesLeft(store, workspaceId, now);
    if (left <= 0) throw new CoreError("INVALID_INPUT",
      `Today's limit of ${SEARCHES_PER_DAY} searches is used. It resets at midnight UTC.`);
    store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(keyOf(workspaceId), JSON.stringify({ date: today(now), count: SEARCHES_PER_DAY - left + 1 }));
  });
}
