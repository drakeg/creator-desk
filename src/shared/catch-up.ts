import { z } from "zod";
import type { InboxItem } from "./comments";
import type { CompetitorEvent } from "./competitors";
import { rankMove, rankText, type KeywordRecord } from "./keywords";

const timestamp = z.iso.datetime({ offset: true });
/** What the creator had already seen. Comments are tracked by refresh time, because one
 * written before they looked can still arrive in a later refresh. */
export const lastLook = z.object({ at: timestamp, commentsThrough: timestamp }).strict();
export type LastLook = z.infer<typeof lastLook>;
/** Used until the creator marks the card as seen for the first time. */
export const FIRST_LOOK_DAYS = 7;
export const CATCH_UP_EXAMPLES = 3;

export interface CatchUpGroup { total: number; examples: { id: string; text: string; detail: string }[] }
export interface CatchUp {
  /** Null until the card has been marked as seen once. */
  since: string | null;
  /** Send this back to mark exactly what is shown as seen, and nothing newer. */
  look: LastLook;
  comments: CatchUpGroup;
  competitors: CatchUpGroup;
  ranks: CatchUpGroup;
  agents: CatchUpGroup & { drafts: number; ideas: number };
}
export interface AgentProposal { id: string; kind: "draft" | "idea"; agent: string; title: string; at: string }

const KINDS: Record<CompetitorEvent["kind"], string> = {
  upload: "New upload", breakout: "Breaking out", speed: "Speeding up", title: "New title", thumbnail: "New thumbnail",
};
const shorten = (value: string, length = 140) => {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};
const after = (at: string, since: string) => Date.parse(at) > Date.parse(since);
const group = <T>(items: T[], example: (item: T) => CatchUpGroup["examples"][number]): CatchUpGroup =>
  ({ total: items.length, examples: items.slice(0, CATCH_UP_EXAMPLES).map(example) });

export function catchUp({ now, seen, inbox, events, channels, proposals, videoTitles, keywords = [] }: {
  now: string; seen: LastLook | null;
  inbox: { fetchedAt: string; items: readonly InboxItem[] } | null;
  events: readonly CompetitorEvent[]; channels: ReadonlyMap<string, string>;
  proposals: readonly AgentProposal[]; videoTitles: ReadonlyMap<string, string>;
  keywords?: readonly KeywordRecord[];
}): CatchUp {
  const first = new Date(Date.parse(now) - FIRST_LOOK_DAYS * 86_400_000).toISOString();
  const since = seen ?? { at: first, commentsThrough: first };
  const newest = <T extends { at: string }>(items: readonly T[]) =>
    items.filter(item => after(item.at, since.at)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  // Comments already reviewed in the inbox need no second look here.
  const comments = (inbox?.items ?? []).filter(item => item.unread && after(item.updatedAt, since.commentsThrough))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const ranks = newest(keywords.flatMap(record => {
    const move = rankMove(record.points);
    return move?.notable ? [{ record, ...move }] : [];
  }));
  const agents = newest(proposals);
  return {
    since: seen?.at ?? null,
    look: { at: now, commentsThrough: inbox?.fetchedAt ?? since.commentsThrough },
    comments: group(comments, item => ({
      id: item.id, text: shorten(item.text), detail: (item.videoId && videoTitles.get(item.videoId)) || "On your channel",
    })),
    competitors: group(newest(events).filter(event => !event.seen), event => ({
      id: event.id, text: `${KINDS[event.kind]}: ${shorten(event.title)}`, detail: channels.get(event.channelId) ?? "Watched channel",
    })),
    ranks: group(ranks, ({ record, from, to }) => ({
      id: record.id, text: `${record.keyword}: ${rankText(to, record.points.at(-1)!.results)}`,
      detail: `was ${rankText(from, record.points.at(-2)!.results)}`,
    })),
    agents: {
      ...group(agents, item => ({
        id: item.id, text: shorten(item.title), detail: `${item.kind === "idea" ? "Idea" : "Video draft"} from ${item.agent}`,
      })),
      drafts: agents.filter(item => item.kind === "draft").length,
      ideas: agents.filter(item => item.kind === "idea").length,
    },
  };
}
