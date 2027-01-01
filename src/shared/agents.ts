import { z } from "zod";

export const AGENT_PORT = 47821;
export const MAX_AGENT_KEYS = 20;
/** Requests by agents that make the app contact YouTube, shared by every key. */
export const AGENT_YOUTUBE_READS_PER_DAY = 100;
/** read: look at saved data. suggest: also leave drafts and ideas for review. Neither can publish. */
export const agentScope = z.enum(["read", "suggest"]);
export type AgentScope = z.infer<typeof agentScope>;
export const agentName = z.string().trim().min(1, "Name the agent or tool.").max(30, "Use 30 characters or fewer.")
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u, "Use letters, numbers, spaces, dots, dashes and underscores.");
export const createAgentKeyInput = z.object({ name: agentName, scope: agentScope }).strict();
export type CreateAgentKeyInput = z.infer<typeof createAgentKeyInput>;
export const agentKeyIdInput = z.object({ id: z.uuid() }).strict();
export const setAgentAccessInput = z.object({ enabled: z.boolean() }).strict();
export interface AgentKey {
  id: string; name: string; scope: AgentScope;
  workspaceId: string; channel: string;
  createdAt: string; lastUsedAt: string | null;
}
export interface AgentActivity {
  at: string; agent: string;
  /** A tool name, or what the creator did to a key. */
  action: string;
  ok: boolean; detail: string;
}
export interface AgentAccessState {
  enabled: boolean;
  running: boolean;
  address: string;
  error: string | null;
  keys: AgentKey[];
  /** Newest first. */
  activity: AgentActivity[];
  youtubeReadsLeft: number;
}
/** The full key is returned once and never again. */
export interface CreatedAgentKey { key: string; state: AgentAccessState }
