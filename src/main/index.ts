import {
  app,
  protocol,
  BrowserWindow,
  nativeImage,
  Notification,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  session,
  safeStorage,
  shell,
} from "electron";
import { basename, join, resolve, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  CoreError,
  errorResult,
  restoreInput,
  type Result,
} from "../shared/contracts";
import { closeSync, readSync, readFileSync } from "node:fs";
import { openRegularFile } from "./storage/files";
import { CredentialVault } from "./credentials";
import { reachQuery } from "../shared/reach";
import { retentionQuery } from "../shared/retention";
import { audienceQuery } from "../shared/audience";
import { saveChange, changeId, officialYouTubeSource } from "../shared/youtube-changes";
import { YouTubeChanges } from "./youtube/change-tracker";
import { Competitors } from "./youtube/competitors";
import { CatchUpCard } from "./storage/catch-up";
import { lastLook } from "../shared/catch-up";
import { Ideas } from "./storage/ideas";
import { DraftVersions } from "./storage/draft-versions";
import { removeDraftVersionInput, saveDraftVersionInput } from "../shared/draft-versions";
import { MAX_THUMBNAILS, MAX_THUMBNAIL_BYTES } from "../shared/thumbnails";
import { thumbnailFile } from "./thumbnails";
import { saveIdeaInput, ideaIdInput } from "../shared/ideas";
import {
  addCompetitorInput, competitorIdInput, pictureFingerprint, setCompetitorChecksInput,
} from "../shared/competitors";
import { Keywords } from "./youtube/keywords";
import { KeywordChecks } from "./youtube/keyword-checks";
import { savedKeywordIdeas } from "./youtube/keyword-ideas";
import { checkKeywordInput, keywordIdInput, rankText, setKeywordChecksInput, trackKeywordInput } from "../shared/keywords";
import { auditQuery } from "../shared/channel-audit";
import { CompetitorChecks } from "./youtube/competitor-checks";
import { AGENT_PORT, agentKeyIdInput, createAgentKeyInput, setAgentAccessInput, type AgentAccessState } from "../shared/agents";
import { AgentAccess } from "./agents/access";
import { AgentServer } from "./agents/server";
import { runAgentTool } from "./agents/tools";
import { suggestChaptersInput } from "../shared/chapters";
import { dailySyncInput } from "../shared/youtube";
import { researchInput } from "../shared/research";
import { descriptionRules, optimizationRequest, approvedMetadataUpdate, savedOptimizationDraftRequest, saveOptimizationDraftRequest } from "../shared/optimization";
import { reviewChannelInput, suggestInput, MAX_TRANSCRIPT } from "../shared/suggestions";
import { parseTranscript } from "./shorts/transcript";
import { commentIdInput, markCommentsInput, refreshCommentsInput } from "../shared/comments";
import { AI } from "./shorts/ai";
import { Shorts } from "./shorts/service";
import { registerShorts } from "./shorts/ipc";
import { loadAppClient } from "./youtube/app-client";
import { googleSetupURL, openGoogleSetupInput } from "./youtube/setup-links";
import { YouTube } from "./youtube/service";
import { CommentChecks } from "./youtube/comment-checks";
import { draftReplyInput, postReplyInput, setChecksInput, threadInput } from "../shared/comment-replies";
import { Store } from "./storage/store";
import { Backups } from "./storage/backups";
import { Reports } from "./imports/reports";
import {
  manageReportInput,
  commitImportInput,
  dashboardInput,
} from "../shared/analytics";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "creator-media",
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
]);
// Built-in publisher configuration is validated by the build script, not
// read from mutable workspace data or passed through renderer IPC.
const brandName = (() => {
  try {
    const data: unknown = JSON.parse(readFileSync(join(__dirname, "branding.json"), "utf8"));
    return z.object({ name: z.string().min(2).max(60) }).parse(data).name;
  } catch {
    return "Creator Desk";
  }
})();
app.setName(brandName);
const customData = process.env.CREATOR_DESK_DATA_DIR;
if (customData) {
  if (!isAbsolute(customData))
    throw new Error("Test data path must be absolute");
  app.setPath("userData", resolve(customData));
}
const locked = app.requestSingleInstanceLock();
let window: BrowserWindow | null = null;
let store: Store;
let backups: Backups;
let reports: Reports;
let youtube: YouTube;
let checks: CommentChecks;
let competitorChecks: CompetitorChecks;
let keywordChecks: KeywordChecks;
let agents: AgentAccess;
let agentServer: AgentServer;
let replyDraft: AbortController | null = null;
let suggesting: AbortController | null = null;
let shorts: Shorts;
const rendererPath = join(__dirname, "../renderer/index.html");
const rendererURL = pathToFileURL(rendererPath).href;
let operations: Promise<unknown> = Promise.resolve();
let closing = false;
let shutdownReady = false;

function handle(
  name: string,
  schema: z.ZodType,
  operation: (input: unknown) => unknown,
) {
  ipcMain.handle(`core:${name}`, (event, input: unknown) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== rendererURL
    )
      return errorResult(
        new CoreError("INVALID_INPUT", "This operation is unavailable."),
      );
    const next = operations.then(async (): Promise<Result<unknown>> => {
      try {
        if (closing) throw new CoreError("CANCELLED", "The app is closing.");
        const parsed = schema.parse(input);
        return { ok: true, value: await operation(parsed) };
      } catch (error) {
        return errorResult(error);
      }
    });
    operations = next;
    return next;
  });
}
const competitors = () => new Competitors(store, () => youtube.publicReader());
const keywords = () => new Keywords(store, () => youtube.publicReader());
/** Runs something in the same queue as the creator's own actions. */
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = operations.then(() => {
    if (closing) throw new CoreError("CANCELLED", "The app is closing.");
    return operation();
  });
  operations = next.catch(() => {});
  return next;
}
const agentState = (): AgentAccessState => ({
  enabled: agents.enabled, running: agentServer.running, address: agentServer.address, error: agentServer.error,
  keys: agents.keys(), activity: agents.activity(), youtubeReadsLeft: agents.youtubeReadsLeft(),
});
/** Stops work that is not part of the operation queue or that the creator is not waiting for. */
function cancelBackground() {
  youtube.cancelAll();
  checks.cancel();
  replyDraft?.abort();
  suggesting?.abort();
}
/** Cancellation bypasses the operation queue so it can interrupt an active fetch. */
function handleImmediate(
  name: string,
  schema: z.ZodType,
  operation: (input: unknown) => unknown,
) {
  ipcMain.handle(`core:${name}`, async (event, input: unknown): Promise<Result<unknown>> => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== rendererURL
    )
      return errorResult(new CoreError("INVALID_INPUT", "This operation is unavailable."));
    try {
      if (closing) throw new CoreError("CANCELLED", "The app is closing.");
      return { ok: true, value: await operation(schema.parse(input)) };
    } catch (error) {
      return errorResult(error);
    }
  });
}
function configureIPC() {
  registerShorts(handle, handleImmediate, shorts, () => window!);
  handle("openGoogleSetup", openGoogleSetupInput, async (input) => {
    await shell.openExternal(googleSetupURL(input));
    return null;
  });
  handle("useAppGoogleClient", z.undefined(), () => youtube.useAppClient());
  handle("openYouTubeChangeSource", z.object({ url: z.string().max(2000) }).strict(), async (input) => {
    const { url } = z.object({ url: z.string().max(2000) }).strict().parse(input);
    if (!officialYouTubeSource(url)) throw new CoreError("INVALID_INPUT", "Choose an approved official HTTPS source.");
    await shell.openExternal(url);
    return null;
  });
  handle("listYouTubeChanges", z.undefined(), () => new YouTubeChanges(store).list());
  handle("saveYouTubeChange", saveChange, (input) => new YouTubeChanges(store).save(saveChange.parse(input)));
  handle("removeYouTubeChange", changeId, (input) => new YouTubeChanges(store).remove(changeId.parse(input)));
  handle("getReach", reachQuery, (input) => youtube.reach(input));
  handle("getRetention", retentionQuery, (input) => youtube.retention(retentionQuery.parse(input)));
  handle("syncRetention", retentionQuery, (input) => youtube.syncRetention(retentionQuery.parse(input)));
  handleImmediate("cancelRetention", z.undefined(), () => youtube.cancelRetention());
  handle("getAudience", audienceQuery, (input) => youtube.audience(audienceQuery.parse(input)));
  handle("syncAudience", audienceQuery, (input) => youtube.syncAudience(audienceQuery.parse(input)));
  handleImmediate("cancelAudience", z.undefined(), () => youtube.cancelAudience());
  handle("getAudit", auditQuery, (input) => youtube.audit(auditQuery.parse(input)));
  handle("syncAudit", auditQuery, (input) => youtube.syncAudit(auditQuery.parse(input)));
  handleImmediate("cancelAudit", z.undefined(), () => youtube.cancelAudit());
  handle("syncReach", z.undefined(), () => youtube.syncReach());
  handle("cancelReach", z.undefined(), () => youtube.cancelReach());
  handle("getChannelHistory", z.undefined(), () => youtube.history());
  handle("syncChannelHistory", z.undefined(), () => youtube.syncHistory());
  handle("cancelChannelSync", z.undefined(), () => youtube.cancelSync());
  handle("openResearchVideo",
    z.object({ videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/) }).strict(),
    async (input) => {
      const { videoId } = z.object({
        videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/),
      }).strict().parse(input);
      await shell.openExternal(`https://www.youtube.com/watch?v=${videoId}`);
      return null;
    });
  handle("getCatchUp", z.undefined(), () => {
    const { snapshot, connected } = youtube.state();
    const history = youtube.history();
    return new CatchUpCard(store).get({
      channelId: snapshot?.id ?? null,
      inbox: connected && snapshot ? youtube.commentsInbox() : null,
      competitors: competitors().list(),
      keywords: keywords().list().keywords,
      // Work by an agent whose key was removed still counts.
      agentNames: [...agents.keys().map(key => key.name), ...agents.activity().map(entry => entry.agent).filter(name => name !== "You")],
      uploads: history && history.channelId === snapshot?.id ? history.uploads?.rows ?? [] : [],
    });
  });
  handle("markCaughtUp", lastLook, (input) => new CatchUpCard(store).mark(input));
  handle("listIdeas", z.undefined(), () => new Ideas(store).list());
  handle("saveIdea", saveIdeaInput, (input) => new Ideas(store).save(saveIdeaInput.parse(input)));
  handle("removeIdea", ideaIdInput, (input) => new Ideas(store).remove(ideaIdInput.parse(input)));
  handle("markCompetitorEventsSeen", z.undefined(), () => competitors().markSeen());
  handleImmediate("getCompetitorChecks", z.undefined(), () => competitorChecks.state());
  handle("setCompetitorChecks", setCompetitorChecksInput, (input) => {
    const result = competitorChecks.set(input);
    void competitorChecks.tick().catch(() => {});
    return result;
  });
  handle("getAgentAccess", z.undefined(), () => agentState());
  handle("setAgentAccess", setAgentAccessInput, async (input) => {
    const { enabled } = setAgentAccessInput.parse(input);
    agents.setEnabled(enabled);
    await agentServer.stop();
    if (enabled) await agentServer.start();
    return agentState();
  });
  handle("createAgentKey", createAgentKeyInput, (input) => {
    const { selectedWorkspaceId, workspaces } = store.state();
    const workspace = workspaces.find((item) => item.id === selectedWorkspaceId);
    if (!workspace) throw new CoreError("INVALID_INPUT", "Select a channel first.");
    return { key: agents.create(createAgentKeyInput.parse(input), workspace), state: agentState() };
  });
  handle("removeAgentKey", agentKeyIdInput, (input) => {
    agents.remove(agentKeyIdInput.parse(input).id);
    return agentState();
  });
  handle("listCompetitors", z.undefined(), () => competitors().list());
  handle("addCompetitor", addCompetitorInput, (input) => competitors().add(input));
  handle("refreshCompetitor", competitorIdInput, (input) => competitors().refresh(input));
  handle("removeCompetitor", competitorIdInput, (input) => competitors().remove(input));
  handle("openCompetitorChannel", competitorIdInput, async (input) => {
    const { channelId } = competitorIdInput.parse(input);
    await shell.openExternal(`https://www.youtube.com/channel/${channelId}`);
    return null;
  });
  handle("listKeywords", z.undefined(), () => keywords().list());
  handle("checkKeyword", checkKeywordInput, (input) => keywords().check(input));
  handle("recheckKeyword", keywordIdInput, (input) => keywords().recheck(input));
  handle("trackKeyword", trackKeywordInput, (input) => keywords().track(input));
  handle("removeKeyword", keywordIdInput, (input) => keywords().remove(input));
  handle("getKeywordIdeas", z.undefined(), () => savedKeywordIdeas({ youtube, competitors, keywords }));
  handleImmediate("getKeywordChecks", z.undefined(), () => keywordChecks.state());
  handle("setKeywordChecks", setKeywordChecksInput, (input) => {
    const result = keywordChecks.set(input);
    void keywordChecks.tick().catch(() => {});
    return result;
  });
  handle("researchVideos", researchInput, (input) => youtube.research(input));
  // Fixed destination only; never accept a renderer-supplied external URL.
  handle("openYouTubeStudio", z.undefined(), async () => {
    await shell.openExternal("https://studio.youtube.com/");
    return null;
  });
  handle("enableYouTubeEditing", z.undefined(), () => youtube.connectEditing());
  handle("applyApprovedMetadata", approvedMetadataUpdate, (input) => youtube.applyApprovedMetadata(input));
  handle("getOwnVideoThumbnail", optimizationRequest, (input) => youtube.ownVideoThumbnail(input));
  handle("optimizeVideo", optimizationRequest, (input) => youtube.optimizeVideo(input));
  // Like reply drafts, a slow local model must not hold up the rest of the app.
  handleImmediate("suggestMetadata", suggestInput, async (input) => {
    if (suggesting) throw new CoreError("INVALID_INPUT", "Suggestions are already being prepared.");
    const controller = new AbortController();
    suggesting = controller;
    try {
      const { kind, original } = suggestInput.parse(input);
      const { context, check } = await youtube.suggestionContext(input);
      const result = await shorts.ai.suggestMetadata(original.videoId, kind, context, controller.signal);
      check();
      return result;
    } finally {
      suggesting = null;
    }
  });
  handleImmediate("suggestChapters", suggestChaptersInput, async (input) => {
    if (suggesting) throw new CoreError("INVALID_INPUT", "Suggestions are already being prepared.");
    const controller = new AbortController();
    suggesting = controller;
    try {
      return await shorts.ai.suggestChapters(suggestChaptersInput.parse(input), controller.signal);
    } finally {
      suggesting = null;
    }
  });
  handleImmediate("cancelSuggestions", z.undefined(), () => {
    suggesting?.abort();
    return null;
  });
  handle("chooseVideoTranscript", z.undefined(), async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: "Choose this video's transcript",
      properties: ["openFile"],
      filters: [{ name: "Transcript", extensions: ["srt", "vtt", "txt"] }],
    });
    const path = result.canceled ? undefined : result.filePaths[0];
    if (!path) return null;
    let text: string;
    try {
      const fd = openRegularFile(path, 2_000_000);
      try { text = readFileSync(fd, "utf8"); } finally { closeSync(fd); }
    } catch {
      throw new CoreError("INVALID_INPUT", "That transcript could not be read. Choose a file under 2 MB.");
    }
    // Only a timed file can place chapters. Plain text has no times to use.
    const cues = /\.(srt|vtt)$/i.test(path) ? parseTranscript(text, Infinity) : [];
    if (cues.length) text = cues.map(cue => cue.text).join("\n");
    text = text.replace(/^\uFEFF/, "").trim();
    if (!text || text.includes("\0") || text.length > MAX_TRANSCRIPT)
      throw new CoreError("INVALID_INPUT", "Choose a text transcript of 240,000 characters or fewer.");
    return { name: basename(path), text, cues };
  });
  handle("reviewChannelMetadata", reviewChannelInput, (input) => youtube.reviewChannelMetadata(input));
  handle("getDescriptionRules", z.undefined(), () => store.descriptionRules());
  handle("saveDescriptionRules", descriptionRules, (input) => store.saveDescriptionRules(input));
  handle("listMetadataChanges", z.undefined(), () => youtube.metadataChanges());
  handle("getOptimizationDraft", savedOptimizationDraftRequest, (input) => {
    const { videoId, channelId } = savedOptimizationDraftRequest.parse(input);
    return store.getOptimizationDraft(videoId, channelId);
  });
  handle("saveOptimizationDraft", saveOptimizationDraftRequest, (input) => {
    const { videoId, channelId, saved } = saveOptimizationDraftRequest.parse(input);
    return store.saveOptimizationDraft(videoId, channelId, saved);
  });
  handle("removeOptimizationDraft", savedOptimizationDraftRequest, (input) => {
    const { videoId, channelId } = savedOptimizationDraftRequest.parse(input);
    return store.saveOptimizationDraft(videoId, channelId, null);
  });
  handle("listDraftVersions", savedOptimizationDraftRequest, (input) =>
    new DraftVersions(store).list(savedOptimizationDraftRequest.parse(input)));
  handle("saveDraftVersion", saveDraftVersionInput, (input) =>
    new DraftVersions(store).save(saveDraftVersionInput.parse(input)));
  handle("removeDraftVersion", removeDraftVersionInput, (input) =>
    new DraftVersions(store).remove(removeDraftVersionInput.parse(input)));
  handle("getChannelEvidence", z.undefined(), () => youtube.evidence());
  handle("chooseThumbnails", z.undefined(), async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: `Choose up to ${MAX_THUMBNAILS} thumbnail images`,
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png"] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    if (result.filePaths.length > MAX_THUMBNAILS)
      throw new CoreError("INVALID_INPUT", `Choose up to ${MAX_THUMBNAILS} images at a time.`);
    return result.filePaths.map((path) => {
      let bytes: Buffer;
      try {
        const fd = openRegularFile(path, MAX_THUMBNAIL_BYTES);
        try { bytes = readFileSync(fd); } finally { closeSync(fd); }
      } catch {
        throw new CoreError("INVALID_INPUT", `${basename(path)} could not be read. Choose a JPG or PNG under 8 MB.`);
      }
      return thumbnailFile(basename(path), bytes);
    });
  });
  handle("getCommentsInbox", z.undefined(), () => youtube.commentsInbox());
  handle("refreshComments", refreshCommentsInput, (input) =>
    youtube.refreshComments(refreshCommentsInput.parse(input)));
  handle("getCommentReplies", commentIdInput, (input) => youtube.commentReplies(input));
  handle("markComments", markCommentsInput, (input) => youtube.markComments(input));
  handle("listCommentReplies", z.undefined(), () => youtube.replies.list());
  handle("postCommentReply", postReplyInput, (input) => youtube.replies.post(input));
  handle("checkCommentReply", threadInput, (input) => youtube.replies.check(input));
  // A local model can take minutes, so drafting must not hold up the rest of the app.
  handleImmediate("draftCommentReply", draftReplyInput, async (input) => {
    if (replyDraft) throw new CoreError("INVALID_INPUT", "A reply is already being drafted.");
    const controller = new AbortController();
    replyDraft = controller;
    try {
      const { context, thread } = await youtube.replyContext(input);
      return { text: await shorts.ai.draftReply(context, controller.signal), thread };
    } finally {
      replyDraft = null;
    }
  });
  handleImmediate("cancelCommentDraft", z.undefined(), () => {
    replyDraft?.abort();
    return null;
  });
  handleImmediate("getCommentChecks", z.undefined(), () => checks.state());
  handle("setCommentChecks", setChecksInput, (input) => {
    const result = checks.set(input);
    void checks.tick().catch(() => {});
    return result;
  });
  handle("openComment", commentIdInput, async (input) => {
    await shell.openExternal(youtube.commentURL(input));
    return null;
  });
  handle("getYouTube", z.undefined(), () => youtube.state());
  handle("connectYouTube", z.undefined(), () => youtube.connect());
  handle("cancelYouTube", z.undefined(), () => youtube.cancel());
  handle("disconnectYouTube", z.undefined(), () => youtube.disconnect());
  handle("syncYouTubeDaily", dailySyncInput, (input) =>
    youtube.syncDaily(dailySyncInput.parse(input)),
  );
  handle("syncYouTubeUploads", z.undefined(), () => youtube.syncUploads());
  handle("syncYouTube", z.undefined(), () => youtube.sync());
  handle("importYouTubeClient", z.undefined(), async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: "Import Google Desktop app credentials",
      properties: ["openFile"],
      filters: [{ name: "Google credentials JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    try {
      const fd = openRegularFile(result.filePaths[0], 64000);
      try {
        const buffer = Buffer.alloc(64001);
        let size = 0;
        while (size < buffer.length) {
          const n = readSync(fd, buffer, size, buffer.length - size, null);
          if (!n) break;
          size += n;
        }
        if (size > 64000) throw new Error("Oversized credentials");
        return youtube.configure(
          JSON.parse(buffer.subarray(0, size).toString("utf8")),
        );
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (error instanceof CoreError) throw error;
      throw new CoreError(
        "INVALID_INPUT",
        "Choose the original JSON credentials downloaded for a Google Desktop app client (under 64 KB).",
      );
    }
  });
  handle("manageReport", manageReportInput, (input) => reports.manage(input));
  handle("getDashboard", dashboardInput, (input) => reports.dashboard(input));
  handle("inspectImport", z.undefined(), async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: "Import channel report",
      properties: ["openFile"],
      filters: [{ name: "CSV or JSON report", extensions: ["csv", "json"] }],
    });
    if (result.canceled || !result.filePaths[0]) {
      reports.cancel();
      return null;
    }
    return reports.inspect(result.filePaths[0]);
  });
  handle("commitImport", commitImportInput, (input) => reports.commit(input));
  handle("cancelImport", z.undefined(), () => {
    reports.cancel();
    return null;
  });
  handle("getState", z.undefined(), () => ({
    ...store.state(),
    version: app.getVersion(),
  }));
  handle("createWorkspace", z.unknown(), (input) => store.create(input));
  handle("selectWorkspace", z.unknown(), (input) => store.select(input));
  handle("renameWorkspace", z.unknown(), (input) => store.rename(input));
  handle("updateAppearance", z.unknown(), (input) => {
    const result = store.setAppearance(input);
    nativeTheme.themeSource = result.appearance;
    return result;
  });
  handle("updateSidebar", z.unknown(), (input) => store.setSidebar(input));
  handle("openDataFolder", z.undefined(), async () => {
    const error = await shell.openPath(store.root);
    if (error)
      throw new CoreError(
        "STORAGE_UNAVAILABLE",
        "The data folder could not be opened.",
      );
    return null;
  });
  handle("exportBackup", z.undefined(), async () => {
    const result = await dialog.showSaveDialog(window!, {
      title: "Export all workspaces",
      defaultPath: `Creator Desk ${new Date().toISOString().slice(0, 10)}.creatorbackup`,
      filters: [{ name: "Creator Desk backup", extensions: ["creatorbackup"] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    await backups.export(result.filePath);
    return { cancelled: false };
  });
  handle("inspectRestore", z.undefined(), async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: "Choose a Creator Desk backup",
      properties: ["openFile"],
      filters: [{ name: "Creator Desk backup", extensions: ["creatorbackup"] }],
    });
    if (result.canceled || !result.filePaths[0]) {
      reports.cancel();
      backups.cancel();
      return null;
    }
    return backups.inspect(result.filePaths[0]);
  });
  handle("confirmRestore", restoreInput, async (input) => {
    const { previewId } = restoreInput.parse(input);
    reports.cancel();
    cancelBackground();
    await shorts.close();
    shorts.reset();
    const state = await backups.restore(previewId);
    nativeTheme.themeSource = state.appearance;
    return state;
  });
  handle("cancelRestore", z.undefined(), () => {
    backups.cancel();
    return null;
  });
}
function openWindow() {
  const bounds = z
    .object({
      width: z.number().min(960).max(2560),
      height: z.number().min(640).max(1800),
    })
    .safeParse(store.setting("windowBounds", null));
  window = new BrowserWindow({
    ...(bounds.success ? bounds.data : { width: 1280, height: 820 }),
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#141b1b" : "#f6f6f2",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const }
      : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.on("ready-to-show", () => window?.show());
  window.on("close", (event) => {
    if (shutdownReady) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    cancelBackground();
    void agentServer.stop();
    void operations.finally(async () => {
      await shorts.close();
      try {
        if (window && !window.isMaximized() && !window.isFullScreen()) {
          const { width, height } = window.getBounds();
          store.saveWindowBounds({ width, height });
        }
      } catch {
        dialog.showErrorBox(
          "Window settings could not be saved",
          "Your workspace data is preserved. Check disk space before opening the app again.",
        );
      }
      reports.cancel();
      backups.cancel();
      shutdownReady = true;
      window?.close();
    });
  });
  window.on("closed", () => {
    window = null;
  });
  void window.loadFile(rendererPath);
}
if (!locked) app.quit();
else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.whenReady().then(() => {
    try {
      store = new Store(app.getPath("userData"));
      backups = new Backups(store);
      reports = new Reports(store);
      const vault = new CredentialVault(store.root, {
        isEncryptionAvailable: () =>
          safeStorage.isEncryptionAvailable() &&
          (process.platform !== "linux" ||
            safeStorage.getSelectedStorageBackend() !== "basic_text"),
        encryptString: (value) => safeStorage.encryptString(value),
        decryptString: (value) => safeStorage.decryptString(value),
      });
      youtube = new YouTube(
        store,
        vault,
        (url) => shell.openExternal(url),
        undefined,
        undefined,
        loadAppClient(join(__dirname, "google-client.json")),
      );
      youtube.fingerprint = (image) => pictureFingerprint(
        nativeImage.createFromBuffer(image).resize({ width: 9, height: 8, quality: "best" }).toBitmap());
      checks = new CommentChecks(store, youtube, enqueue);
      competitorChecks = new CompetitorChecks(store, youtube, competitors, enqueue, (events, list) => {
        if (!Notification.isSupported()) return;
        const channel = list.channels.find((item) => item.channelId === events[0]!.channelId)?.title ?? "A watched channel";
        new Notification({
          title: `${channel}: ${events.length} ${events.length === 1 ? "change" : "changes"}`,
          body: events[0]!.title,
        }).show();
      });
      keywordChecks = new KeywordChecks(store, youtube, keywords, enqueue, ({ keyword, points }, { from, to }) => {
        if (!Notification.isSupported()) return;
        new Notification({
          title: `“${keyword}”: ${rankText(to, points.at(-1)!.results)}`,
          body: `Your best video was ${rankText(from, points.at(-2)!.results)} at the check before.`,
        }).show();
      });
      agents = new AgentAccess(store.root);
      agentServer = new AgentServer(agents, (name, input, key) => enqueue(() => runAgentTool(name, input, key, {
        store, youtube, competitors, keywords, useYouTube: () => agents.useYouTube(),
      })), app.getVersion(), Number(process.env.CREATOR_DESK_AGENT_PORT) || AGENT_PORT);
      if (agents.enabled) void agentServer.start();
      // Checks stop with the app. There is no background service.
      setInterval(() => {
        if (closing) return;
        void checks.tick().catch(() => {});
        void competitorChecks.tick().catch(() => {});
        void keywordChecks.tick().catch(() => {});
      }, 30_000);
      shorts = new Shorts(store, new AI(store, vault));
      protocol.handle("creator-media", (request) => shorts.response(request));
      nativeTheme.themeSource = store.state().appearance;
      session.defaultSession.setPermissionRequestHandler(
        (_webContents, _permission, callback) => callback(false),
      );
      session.defaultSession.setPermissionCheckHandler(() => false);
      session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
        callback({
          cancel:
            !details.url.startsWith("file:") &&
            !details.url.startsWith("devtools:") &&
            !details.url.startsWith("creator-media:"),
        }),
      );
      configureIPC();
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
          { role: "editMenu" },
          {
            label: "View",
            submenu: [
              { role: "resetZoom" },
              { role: "zoomIn" },
              { role: "zoomOut" },
              { type: "separator" },
              { role: "togglefullscreen" },
            ],
          },
          { role: "windowMenu" },
          {
            role: "help",
            submenu: [
              {
                label: "About this preview",
                click: () => {
                  void dialog.showMessageBox({
                    message: `${brandName} ${app.getVersion()}`,
                    detail:
                      "Review channel analytics, research topics, watch other public channels, plan video ideas, improve your own uploads with optional AI suggestions, triage comments and create Shorts. Your work stays in a local database you can back up.",
                  });
                },
              },
            ],
          },
        ]),
      );
      openWindow();
    } catch (error) {
      const result = errorResult(error);
      dialog.showErrorBox(
        "Creator Desk could not open",
        result.ok ? "" : result.error.message,
      );
      app.quit();
    }
  });
  app.on("activate", () => {
    if (!window && store) {
      closing = false;
      shutdownReady = false;
      if (agents.enabled) void agentServer.start();
      openWindow();
    }
  });
  app.on("before-quit", (event) => {
    if (!shutdownReady && window) {
      event.preventDefault();
      window.close();
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => store?.close());
}
