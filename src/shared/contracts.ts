import type {
  ManageReportInput,
  ImportPreview,
  CommitImportInput,
  DashboardInput,
  Dashboard,
} from "./analytics";
import { z } from "zod";
import type { DailySyncInput, SyncReportResult, YouTubeState } from "./youtube";
export const workspaceName = z
  .string()
  .trim()
  .min(1, "Enter a workspace name.")
  .max(80, "Use 80 characters or fewer.")
  .refine(
    (v) =>
      Array.from(v).every(
        (c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127,
      ),
    "Use a name without control characters.",
  );
export const appearance = z.enum(["system", "light", "dark"]);
export const nameInput = z.object({ name: workspaceName }).strict();
export const idInput = z.object({ id: z.uuid() }).strict();
export const renameInput = idInput.extend({ name: workspaceName }).strict();
export const appearanceInput = z.object({ mode: appearance }).strict();
export const sidebarInput = z.object({ collapsed: z.boolean() }).strict();
export const restoreInput = z.object({ previewId: z.uuid() }).strict();
export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}
export interface CoreState {
  workspaces: Workspace[];
  selectedWorkspaceId: string | null;
  appearance: z.infer<typeof appearance>;
  sidebarCollapsed: boolean;
  dataLocation: string;
  version: string;
}
export interface RestorePreview {
  previewId: string;
  createdAt: string;
  workspaces: { id: string; name: string }[];
}
export type CoreErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "STORAGE_UNAVAILABLE"
  | "UNSUPPORTED_VERSION"
  | "INVALID_BACKUP"
  | "CANCELLED"
  | "REMOTE_ERROR";
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: CoreErrorCode; message: string } };
export interface DesktopCore {
  readonly shorts: import("./shorts").ShortsAPI;
  readonly runtime: { sandboxed: boolean; contextIsolated: boolean };
  getState(): Promise<Result<CoreState>>;
  openGoogleSetup(input: {
    page: import("./google-setup").GoogleSetupPage;
  }): Promise<Result<null>>;
  useAppGoogleClient(): Promise<Result<YouTubeState>>;
  openResearchVideo(input: { videoId: string }): Promise<Result<null>>;
  researchVideos(input: import("./research").ResearchInput): Promise<Result<import("./research").ResearchResults>>;
  listKeywords(): Promise<Result<import("./keywords").KeywordList>>;
  checkKeyword(input: import("./keywords").CheckKeywordInput): Promise<Result<import("./keywords").KeywordList>>;
  recheckKeyword(input: { id: string }): Promise<Result<import("./keywords").KeywordList>>;
  trackKeyword(input: import("./keywords").TrackKeywordInput): Promise<Result<import("./keywords").KeywordList>>;
  removeKeyword(input: { id: string }): Promise<Result<import("./keywords").KeywordList>>;
  getKeywordIdeas(): Promise<Result<import("./keywords").KeywordIdeas>>;
  getKeywordChecks(): Promise<Result<import("./keywords").KeywordCheckState>>;
  setKeywordChecks(input: import("./keywords").SetKeywordChecksInput): Promise<Result<import("./keywords").KeywordCheckState>>;
  getAudit(input: import("./channel-audit").AuditQuery): Promise<Result<import("./channel-audit").AuditRecord | null>>;
  syncAudit(input: import("./channel-audit").AuditQuery): Promise<Result<import("./channel-audit").AuditRecord>>;
  cancelAudit(): Promise<Result<null>>;
  getCatchUp(): Promise<Result<import("./catch-up").CatchUp>>;
  markCaughtUp(input: import("./catch-up").LastLook): Promise<Result<import("./catch-up").LastLook>>;
  listIdeas(): Promise<Result<import("./ideas").IdeaRecord[]>>;
  saveIdea(input: import("./ideas").SaveIdeaInput): Promise<Result<import("./ideas").IdeaRecord[]>>;
  removeIdea(input: { id: string }): Promise<Result<import("./ideas").IdeaRecord[]>>;
  listCompetitors(): Promise<Result<import("./competitors").CompetitorList>>;
  addCompetitor(input: { channel: string }): Promise<Result<import("./competitors").CompetitorList>>;
  refreshCompetitor(input: { channelId: string }): Promise<Result<import("./competitors").CompetitorList>>;
  removeCompetitor(input: { channelId: string }): Promise<Result<import("./competitors").CompetitorList>>;
  openCompetitorChannel(input: { channelId: string }): Promise<Result<null>>;
  openYouTubeStudio(): Promise<Result<null>>;
  enableYouTubeEditing(): Promise<Result<YouTubeState>>;
  applyApprovedMetadata(input: import("./optimization").ApprovedMetadataUpdate): Promise<Result<import("./optimization").OptimizationResult>>;
  getOwnVideoThumbnail(input: { videoId: string }): Promise<Result<string | null>>;
  optimizeVideo(input: { videoId: string }): Promise<Result<import("./optimization").OptimizationResult>>;
  suggestMetadata(input: import("./suggestions").SuggestInput): Promise<Result<import("./suggestions").Suggestions>>;
  cancelSuggestions(): Promise<Result<null>>;
  suggestChapters(input: import("./chapters").SuggestChaptersInput): Promise<Result<import("./chapters").ChapterSuggestion[]>>;
  markCompetitorEventsSeen(): Promise<Result<import("./competitors").CompetitorList>>;
  getCompetitorChecks(): Promise<Result<import("./competitors").CompetitorCheckState>>;
  setCompetitorChecks(input: import("./competitors").SetCompetitorChecksInput): Promise<Result<import("./competitors").CompetitorCheckState>>;
  getAgentAccess(): Promise<Result<import("./agents").AgentAccessState>>;
  setAgentAccess(input: { enabled: boolean }): Promise<Result<import("./agents").AgentAccessState>>;
  createAgentKey(input: import("./agents").CreateAgentKeyInput): Promise<Result<import("./agents").CreatedAgentKey>>;
  removeAgentKey(input: { id: string }): Promise<Result<import("./agents").AgentAccessState>>;
  chooseVideoTranscript(): Promise<Result<{ name: string; text: string; cues: import("./shorts").Cue[] } | null>>;
  reviewChannelMetadata(input: import("./suggestions").ReviewChannelInput): Promise<Result<import("./suggestions").ChannelReview>>;
  getDescriptionRules(): Promise<Result<import("./optimization").DescriptionRules>>;
  saveDescriptionRules(input: import("./optimization").DescriptionRules): Promise<Result<import("./optimization").DescriptionRules>>;
  listMetadataChanges(): Promise<Result<import("./suggestions").MetadataChange[]>>;
  getOptimizationDraft(input: import("./optimization").SavedOptimizationDraftRequest): Promise<Result<import("./optimization").SavedOptimizationDraft | null>>;
  saveOptimizationDraft(input: import("./optimization").SaveOptimizationDraftRequest): Promise<Result<null>>;
  removeOptimizationDraft(input: import("./optimization").SavedOptimizationDraftRequest): Promise<Result<null>>;
  listDraftVersions(input: import("./optimization").SavedOptimizationDraftRequest): Promise<Result<import("./draft-versions").DraftVersion[]>>;
  saveDraftVersion(input: import("./draft-versions").SaveDraftVersionInput): Promise<Result<import("./draft-versions").DraftVersion[]>>;
  removeDraftVersion(input: import("./draft-versions").RemoveDraftVersionInput): Promise<Result<import("./draft-versions").DraftVersion[]>>;
  getChannelEvidence(): Promise<Result<import("./evidence").ChannelEvidence>>;
  chooseThumbnails(): Promise<Result<import("./thumbnails").ThumbnailFile[] | null>>;
  getCommentsInbox(): Promise<Result<import("./comments").InboxSnapshot | null>>;
  refreshComments(input: import("./comments").RefreshCommentsInput): Promise<Result<import("./comments").InboxSnapshot>>;
  getCommentReplies(input: { id: string }): Promise<Result<import("./comments").ThreadReplies>>;
  markComments(input: import("./comments").MarkCommentsInput): Promise<Result<import("./comments").InboxSnapshot>>;
  openComment(input: { id: string }): Promise<Result<null>>;
  listCommentReplies(): Promise<Result<import("./comment-replies").ReplyRecord[]>>;
  postCommentReply(input: import("./comment-replies").PostReplyInput): Promise<Result<import("./comment-replies").PostReplyResult>>;
  checkCommentReply(input: { threadId: string }): Promise<Result<import("./comment-replies").PostReplyResult>>;
  draftCommentReply(input: import("./comment-replies").DraftReplyInput): Promise<Result<import("./comment-replies").DraftReplyResult>>;
  cancelCommentDraft(): Promise<Result<null>>;
  getCommentChecks(): Promise<Result<import("./comment-replies").CommentCheckState>>;
  setCommentChecks(input: import("./comment-replies").SetChecksInput): Promise<Result<import("./comment-replies").CommentCheckState>>;
  getYouTube(): Promise<Result<YouTubeState>>;
  importYouTubeClient(): Promise<Result<YouTubeState | null>>;
  connectYouTube(): Promise<Result<YouTubeState>>;
  cancelYouTube(): Promise<Result<YouTubeState>>;
  disconnectYouTube(): Promise<Result<YouTubeState>>;
  getReach(
    input: import("./reach").ReachQuery,
  ): Promise<Result<import("./reach").ReachOverview>>;
  syncReach(): Promise<Result<import("./reach").ReachOverview>>;
  openYouTubeChangeSource(input: { url: string }): Promise<Result<null>>;
  listYouTubeChanges(): Promise<Result<import("./youtube-changes").ChangeRecord[]>>;
  saveYouTubeChange(input: z.infer<typeof import("./youtube-changes").saveChange>): Promise<Result<import("./youtube-changes").ChangeRecord[]>>;
  removeYouTubeChange(input: z.infer<typeof import("./youtube-changes").changeId>): Promise<Result<import("./youtube-changes").ChangeRecord[]>>;
  getRetention(input: import("./retention").RetentionQuery): Promise<Result<import("../main/youtube/retention-cache").RetentionCacheRecord | null>>;
  syncRetention(input: import("./retention").RetentionQuery): Promise<Result<import("../main/youtube/retention-cache").RetentionCacheRecord>>;
  cancelRetention(): Promise<Result<null>>;
  getAudience(input: import("./audience").AudienceQuery): Promise<Result<import("./audience").AudienceRecord | null>>;
  syncAudience(input: import("./audience").AudienceQuery): Promise<Result<import("./audience").AudienceRecord>>;
  cancelAudience(): Promise<Result<null>>;
  cancelReach(): Promise<Result<null>>;
  getChannelHistory(): Promise<
    Result<import("./youtube").ChannelHistory | null>
  >;
  syncChannelHistory(): Promise<Result<import("./youtube").ChannelHistory>>;
  cancelChannelSync(): Promise<Result<null>>;
  syncYouTube(): Promise<Result<YouTubeState>>;
  syncYouTubeDaily(input: DailySyncInput): Promise<Result<SyncReportResult>>;
  syncYouTubeUploads(): Promise<Result<SyncReportResult>>;
  inspectImport(): Promise<Result<ImportPreview | null>>;
  commitImport(
    input: CommitImportInput,
  ): Promise<Result<{ reportId: string; duplicate: boolean }>>;
  cancelImport(): Promise<Result<null>>;
  manageReport(input: ManageReportInput): Promise<Result<Dashboard>>;
  getDashboard(input: DashboardInput): Promise<Result<Dashboard>>;
  createWorkspace(input: { name: string }): Promise<Result<Workspace>>;
  selectWorkspace(input: { id: string }): Promise<Result<CoreState>>;
  renameWorkspace(input: {
    id: string;
    name: string;
  }): Promise<Result<Workspace>>;
  updateAppearance(input: {
    mode: CoreState["appearance"];
  }): Promise<Result<CoreState>>;
  updateSidebar(input: { collapsed: boolean }): Promise<Result<CoreState>>;
  exportBackup(): Promise<Result<{ cancelled: boolean }>>;
  inspectRestore(): Promise<Result<RestorePreview | null>>;
  confirmRestore(input: { previewId: string }): Promise<Result<CoreState>>;
  cancelRestore(): Promise<Result<null>>;
  openDataFolder(): Promise<Result<null>>;
}
export class CoreError extends Error {
  constructor(
    public code: CoreErrorCode,
    message: string,
  ) {
    super(message);
  }
}
export function errorResult(error: unknown): Result<never> {
  if (error instanceof CoreError)
    return { ok: false, error: { code: error.code, message: error.message } };
  if (error instanceof z.ZodError)
    return {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: error.issues[0]?.message ?? "Invalid input.",
      },
    };
  return {
    ok: false,
    error: {
      code: "STORAGE_UNAVAILABLE",
      message:
        "The change could not be saved. Check available disk space and folder permissions, then try again.",
    },
  };
}
