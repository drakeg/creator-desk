import type { DatabaseSync } from "node:sqlite";
import { catchUp, lastLook, type AgentProposal, type CatchUp, type LastLook } from "../../shared/catch-up";
import type { InboxSnapshot } from "../../shared/comments";
import type { CompetitorList } from "../../shared/competitors";
import type { KeywordRecord } from "../../shared/keywords";
import { CoreError } from "../../shared/contracts";
import { DraftVersions } from "./draft-versions";
import { Ideas } from "./ideas";
import type { Store } from "./store";

const PREFIX = "last-look:";
export function validateLastLook(db: DatabaseSync, workspaces: { id: string }[]) {
  for (const row of db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=?").all(PREFIX.length, PREFIX))
    if (!workspaces.some(({ id }) => row.key === PREFIX + id) || !lastLook.safeParse(JSON.parse(String(row.value))).success)
      throw new CoreError("INVALID_BACKUP", "A saved Dashboard marker is invalid.");
}
/** Agents sign their work: "Name: label" on a draft version, "Suggested by Name." in an idea's notes. */
export function agentProposals(store: Store, channelId: string | null, agentNames: string[]): AgentProposal[] {
  // Longest first, so "Maya B" is not taken for "Maya".
  const names = [...new Set(agentNames)].sort((a, b) => b.length - a.length);
  const ideas = new Ideas(store).list().flatMap((idea): AgentProposal[] => {
    const agent = names.find(name => idea.notes.startsWith(`Suggested by ${name}.`));
    return agent ? [{ id: idea.id, kind: "idea", agent, title: idea.title, at: idea.createdAt }] : [];
  });
  // Ideas belong to the workspace. Video drafts belong to the connected channel.
  const drafts = (channelId ? new DraftVersions(store).all(channelId) : []).flatMap((version): AgentProposal[] => {
    const agent = names.find(name => version.name.startsWith(`${name}: `));
    return agent ? [{ id: version.id, kind: "draft", agent, title: version.draft.title, at: version.savedAt }] : [];
  });
  return [...ideas, ...drafts];
}
export class CatchUpCard {
  constructor(private readonly store: Store, private readonly now: () => Date = () => new Date()) {}
  private key() {
    const id = this.store.state().selectedWorkspaceId;
    if (!id) throw new CoreError("INVALID_INPUT", "Select a channel workspace first.");
    return PREFIX + id;
  }
  get({ channelId, inbox, competitors, agentNames, uploads, keywords = [] }: {
    channelId: string | null; inbox: InboxSnapshot | null; competitors: CompetitorList;
    agentNames: string[]; uploads: readonly { id: string; title: string }[]; keywords?: readonly KeywordRecord[];
  }): CatchUp {
    const saved = lastLook.safeParse(this.store.setting<unknown>(this.key(), null));
    return catchUp({
      now: this.now().toISOString(), seen: saved.success ? saved.data : null, inbox,
      events: competitors.events,
      channels: new Map(competitors.channels.map(channel => [channel.channelId, channel.title])),
      keywords,
      proposals: agentProposals(this.store, channelId, agentNames),
      videoTitles: new Map(uploads.map(upload => [upload.id, upload.title])),
    });
  }
  mark(input: unknown): LastLook {
    const look = lastLook.parse(input);
    if (Date.parse(look.at) > this.now().getTime() + 1000)
      throw new CoreError("INVALID_INPUT", "That time has not happened yet.");
    const key = this.key();
    this.store.transaction(() => this.store.db.prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(key, JSON.stringify(look)));
    return look;
  }
}
