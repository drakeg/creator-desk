import { z } from "zod";
import { savedOptimizationDraft, savedOptimizationDraftRequest } from "./optimization";

export const MAX_VERSIONS_PER_VIDEO = 5;
export const MAX_VERSIONS_PER_WORKSPACE = 100;
const fields = {
  channelId: savedOptimizationDraftRequest.shape.channelId,
  name: z.string().trim().min(1, "Name this version.").max(40),
  draft: savedOptimizationDraft.shape.draft,
};
/** A named copy of a local draft. Saving one never approves or publishes anything. */
export const draftVersion = z.object({ ...fields, id: z.uuid(), savedAt: z.iso.datetime() }).strict();
export type DraftVersion = z.infer<typeof draftVersion>;
export const saveDraftVersionInput = savedOptimizationDraftRequest.extend({
  name: fields.name, draft: fields.draft,
}).strict();
export type SaveDraftVersionInput = z.infer<typeof saveDraftVersionInput>;
export const removeDraftVersionInput = savedOptimizationDraftRequest.extend({ id: z.uuid() }).strict();
export type RemoveDraftVersionInput = z.infer<typeof removeDraftVersionInput>;
