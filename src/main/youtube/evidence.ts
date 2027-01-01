import {
  changeResult, clickEvidence, evidenceFocus, EVIDENCE_DAYS, openingEvidence, pacificDay,
  type ChangeResult, type ChannelEvidence, type OpeningEvidence, type ReachTotals,
} from "../../shared/evidence";
import type { ReachRow } from "../../shared/reach";
import type { Store } from "../storage/store";
import { History } from "./history";
import { ReachCache } from "./reach-cache";
import { reachTotals } from "./reach-overview";
import { RetentionCache } from "./retention-cache";

/** Saved Reach and Retention facts for the channel's own uploads. Never uses the network. */
export function readEvidence(store: Store, channelId: string): ChannelEvidence {
  const workspaceId = store.state().selectedWorkspaceId;
  const history = workspaceId ? new History(store).load(workspaceId) : null;
  const uploads = history?.channelId === channelId ? history.uploads?.rows ?? [] : [];
  const batches = new ReachCache(store, channelId).read()
    .sort((a, b) => a.metadata.day.localeCompare(b.metadata.day)).slice(-EVIDENCE_DAYS);
  const rows = new Map<string, ReachRow[]>();
  for (const batch of batches) for (const row of batch.rows) {
    if (row[0] === null) continue;
    const list = rows.get(row[0]);
    if (list) list.push(row); else rows.set(row[0], [row]);
  }
  const videos = uploads.map(upload => ({
    id: upload.id, title: upload.title, durationSeconds: upload.durationSeconds ?? null,
    ...reachTotals(rows.get(upload.id) ?? []),
  }));
  // One curve per video: the one covering the latest dates, then the latest refresh.
  const curves = new Map(new RetentionCache(store).list(channelId)
    .filter(record => record.points.length)
    .sort((a, b) => a.query.endDate.localeCompare(b.query.endDate) || a.fetchedAt.localeCompare(b.fetchedAt))
    .map(record => [record.query.videoId, record]));
  return {
    reach: batches.length ? {
      firstDay: batches[0]!.metadata.day, lastDay: batches.at(-1)!.metadata.day, days: batches.length,
    } : null,
    curves: videos.filter(video => curves.has(video.id)).length,
    videos: videos.flatMap(video => {
      const clicks = rows.has(video.id) ? clickEvidence(video, videos) : null;
      const curve = curves.get(video.id);
      const reading = curve ? openingEvidence(curve.points, video.durationSeconds) : null;
      const opening: OpeningEvidence | null = curve && reading
        ? { ...reading, startDate: curve.query.startDate, endDate: curve.query.endDate } : null;
      return clicks || opening
        ? [{ videoId: video.id, title: video.title, clicks, opening, focus: evidenceFocus(clicks, opening) }] : [];
    }),
  };
}

/** What saved Reach days show before and after each change. `all` holds every recorded change. */
export function readChangeResults<T extends { videoId: string; at: string }>(
  store: Store, channelId: string, shown: readonly T[], all: readonly { id: string; videoId: string; at: string }[],
  idOf: (change: T) => string,
): (T & { result: ChangeResult })[] {
  if (!shown.length) return [];
  const byDay = new Map(new ReachCache(store, channelId).read().map(batch => [batch.metadata.day, batch.rows]));
  const saved = new Set(byDay.keys());
  return shown.map(change => {
    const totals = (days: string[], others: boolean): ReachTotals => reachTotals(
      days.flatMap(day => byDay.get(day) ?? [])
        .filter(row => others ? row[0] !== null && row[0] !== change.videoId : row[0] === change.videoId));
    const near = all.filter(item => item.videoId === change.videoId && item.id !== idOf(change))
      .map(item => pacificDay(item.at));
    return { ...change, result: changeResult(pacificDay(change.at), near, saved, totals) };
  });
}
