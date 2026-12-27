export type DraftOperation = "save" | "remove" | "publish";

/** Synchronous lock for renderer event handlers, before React renders busy state.
 * Local operations can overlap for different videos; only one publish may run
 * at once and no new local operation may start while publishing. */
export function beginOptimizationOperation(
  active: Map<string, DraftOperation>,
  videoId: string,
  operation: DraftOperation,
): boolean {
  if (active.has(videoId) || [...active.values()].includes("publish")) return false;
  active.set(videoId, operation);
  return true;
}
