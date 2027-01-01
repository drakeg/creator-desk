import { z } from "zod";
import { randomUUID } from "node:crypto";
import { CoreError } from "../../shared/contracts";
import {
  channelSnapshot,
  type YouTubeState,
  type ChannelSnapshot,
} from "../../shared/youtube";
import { CredentialVault } from "../credentials";
import { Store } from "../storage/store";
import { CHECKS, readInbox, writeInbox } from "../storage/comments";
import { CommentReplies } from "./comment-replies";
import { draftReplyInput, type ReplyContext } from "../../shared/comment-replies";
import {
  authorize as authorizeGoogle,
  desktopClient,
  exchange,
  ANALYTICS_SCOPE,
  SCOPES,
  EDIT_SCOPE,
  tokens,
  type Client,
  type Tokens,
} from "./oauth";
import { reachSetup, type ReachOverview } from "../../shared/reach";
import { ReachCache } from "./reach-cache";
import { readChangeResults, readEvidence } from "./evidence";
import type { ChannelEvidence } from "../../shared/evidence";
import { RetentionCache } from "./retention-cache";
import { fetchVideoRetention } from "./retention";
import { fetchAudience, readAudience, saveAudience } from "./audience";
import { auditCache, fetchAudit, saveAudit } from "./channel-audit";
import { reserveSearch, searchesLeft } from "./search-allowance";
import { auditQuery, type AuditQuery, type AuditRecord } from "../../shared/channel-audit";
import { audienceQuery, type AudienceQuery } from "../../shared/audience";
import { retentionQuery, type RetentionQuery } from "../../shared/retention";
import { ingestReachReports } from "./reach-ingest";
import { readReachOverview, reachSetupKey } from "./reach-overview";
import { Reporting } from "./reporting";
import type { PublicReader } from "./competitors";
import { History, historicalDaily } from "./history";
import { Reports } from "../imports/reports";
import { dailyReport, uploadReport } from "./report-data";
import { dailySyncInput, type DailySyncInput } from "../../shared/youtube";
import { GoogleError, googleJSON, type Transport } from "./http";
import { researchInput, searchResponse, videosResponse, combineResearchResults } from "../../shared/research";
import { missingSections, optimizationRequest, optimizationResult, approvedMetadataUpdate } from "../../shared/optimization";
import {
  reviewChannelInput, suggestInput, type ChannelReview, type MetadataChange, type SuggestionContext,
} from "../../shared/suggestions";
import {
  commentIdInput, inboxSnapshot, markCommentsInput, parseReplies, parseThreads, refreshCommentsInput,
  replyPage, threadPage, type RefreshCommentsInput, type ThreadReplies,
} from "../../shared/comments";
const CLIENT = "youtube-client";
const key = (id: string) => `youtube-${id}`;
const editKey = (id: string) => `youtube-edit-${id}`;
const cacheKey = (id: string) => `youtube-snapshot-${id}`;
const count = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
const channels = z.object({
  items: z
    .array(
      z.object({
        id: channelSnapshot.shape.id,
        snippet: z.object({
          title: z.string().min(1).max(200),
          publishedAt: z.iso.datetime({ offset: true }).optional(),
        }),
        statistics: z.object({
          viewCount: count.optional(),
          subscriberCount: count.optional(),
          hiddenSubscriberCount: z.boolean().optional(),
          videoCount: count.optional(),
        }),
      }),
    )
    .max(50),
});
type Authorize = (
  client: Client,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
  transport?: Transport,
  scopes?: string[],
) => Promise<Tokens>;
export class YouTube {
  private syncs = new Map<
    string,
    { controller: AbortController; message: string }
  >();
  private reachControllers = new Map<string, AbortController>();
  private retentionControllers = new Map<string, AbortController>();
  private audienceControllers = new Map<string, AbortController>();
  private auditControllers = new Map<string, AbortController>();
  private reachRefreshes = new Map<string, Promise<ReachOverview>>();
  private reachJobs = new Map<
    string,
    Promise<Awaited<ReturnType<Reporting["ensureReachJob"]>>>
  >();
  private attempts = new Map<string, AbortController>();
  private errors = new Map<string, string>();
  private editAttempts = new Map<string, AbortController>();
  private editErrors = new Map<string, string>();
  readonly replies: CommentReplies;
  constructor(
    private store: Store,
    private vault: CredentialVault,
    private open: (url: string) => Promise<void>,
    private transport: Transport = (url, init) => fetch(url, init),
    private authorize: Authorize = authorizeGoogle,
    private appClient: Client | null = null,
  ) {
    this.replies = new CommentReplies(store, {
      connection: () => this.commentsConnection(),
      inbox: () => this.commentsInbox(),
      editToken: (workspace, channelId) => this.editingAccess(workspace, channelId),
      transport,
    });
  }
  private workspace() {
    const id = this.store.state().selectedWorkspaceId;
    if (!id)
      throw new CoreError(
        "INVALID_INPUT",
        "Select a workspace before connecting to YouTube.",
      );
    return id;
  }
  state(): YouTubeState {
    const id = this.store.state().selectedWorkspaceId;
    const parsed = channelSnapshot
      .nullable()
      .safeParse(id ? this.store.setting(cacheKey(id), null) : null);
    return {
      configured: this.vault.has(CLIENT) || !!this.appClient,
      appClientAvailable: !!this.appClient,
      clientSource: this.vault.has(CLIENT)
        ? "custom"
        : this.appClient
          ? "app"
          : "none",
      connected: !!id && this.vault.has(key(id)),
      pending: !!id && this.attempts.has(id),
      error: id ? this.errors.get(id) || null : null,
      editingConnected: !!id && this.vault.has(editKey(id)),
      editingPending: !!id && this.editAttempts.has(id),
      editingError: id ? this.editErrors.get(id) || null : null,
      snapshot: parsed.success ? parsed.data : null,
      reachSync: !!id && this.reachControllers.has(id),
      sync:
        id && this.syncs.has(id)
          ? { message: this.syncs.get(id)!.message }
          : null,
    };
  }
  configure(input: unknown) {
    const client = z
      .object({ installed: desktopClient })
      .parse(input).installed;
    this.requireConfigurable();
    this.vault.set(CLIENT, JSON.stringify(client));
    return this.state();
  }
  private requireConfigurable() {
    // Keep clients with their tokens: replacing application configuration cannot silently rebind an account.
    if (
      this.store.state().workspaces.some((w) => this.vault.has(key(w.id)) || this.vault.has(editKey(w.id))) ||
      this.attempts.size || this.editAttempts.size
    )
      throw new CoreError(
        "INVALID_INPUT",
        "Disconnect YouTube in all workspaces before replacing Google application credentials.",
      );
  }
  useAppClient() {
    if (!this.appClient)
      throw new CoreError(
        "INVALID_INPUT",
        "This build does not include a Creator Desk Google client.",
      );
    this.requireConfigurable();
    this.vault.delete(CLIENT);
    return this.state();
  }
  connect() {
    const id = this.workspace();
    if (this.attempts.has(id))
      throw new CoreError(
        "INVALID_INPUT",
        "A connection is already in progress.",
      );
    if (this.vault.has(key(id)))
      throw new CoreError(
        "INVALID_INPUT",
        "Disconnect the current account before connecting another.",
      );
    const saved = this.vault.has(CLIENT) ? this.vault.get(CLIENT) : null;
    const client = saved
      ? desktopClient.parse(JSON.parse(saved))
      : this.appClient;
    if (!client)
      throw new CoreError(
        "INVALID_INPUT",
        "Import Google Desktop app credentials first, or use a build configured by the publisher.",
      );
    this.vault.assertAvailable();
    const controller = new AbortController();
    this.attempts.set(id, controller);
    this.errors.delete(id);
    void this.authorize(client, this.open, controller.signal, this.transport)
      .then((value) => {
        if (!controller.signal.aborted)
          this.vault.set(key(id), JSON.stringify({ client, tokens: value }));
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          this.errors.set(
            id,
            error instanceof CoreError
              ? error.message
              : "Google sign-in failed. Check your desktop OAuth configuration and try again.",
          );
      })
      .finally(() => {
        if (this.attempts.get(id) === controller) this.attempts.delete(id);
      });
    return this.state();
  }
  /** Editing permissions are separate and never needed to read recommendations.
   * The elevated scope can also authorize deleting videos/comments: warn before prompting.
   */
  connectEditing() {
    const id = this.workspace();
    const connection = this.state();
    if (!connection.connected || !connection.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your YouTube channel first.");
    if (this.vault.has(editKey(id)) || this.editAttempts.has(id))
      throw new CoreError("INVALID_INPUT", "Editing is already connected or authorization is pending.");
    const stored = this.vault.get(key(id));
    if (!stored)
      throw new CoreError("INVALID_INPUT", "Read-only channel connection is required first.");
    const account = z.object({ client: desktopClient, tokens }).parse(JSON.parse(stored));
    const channelId = connection.snapshot.id;
    this.vault.assertAvailable();
    const controller = new AbortController();
    this.editAttempts.set(id, controller);
    this.editErrors.delete(id);
    void this.authorize(account.client, this.open, controller.signal, this.transport,
      [...SCOPES, EDIT_SCOPE])
      .then(async (token) => {
        if (controller.signal.aborted) return;
        if (!token.scopes.includes(EDIT_SCOPE))
          throw new CoreError("REMOTE_ERROR", "Google did not grant the requested editing permission.");
        const result = z.object({
          items: z.array(z.object({ id: channelSnapshot.shape.id })).max(10),
        }).safeParse(await googleJSON(
          "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true",
          { headers: { Authorization: `Bearer ${token.access_token}` },
            signal: controller.signal }, this.transport,
        ));
        if (!result.success || result.data.items.length !== 1 ||
            result.data.items[0]!.id !== channelId)
          throw new CoreError("INVALID_INPUT", "The Google account granting edit access does not match this channel.");
        if (!controller.signal.aborted && this.store.state().selectedWorkspaceId === id &&
            this.vault.get(key(id)) === stored && this.state().snapshot?.id === channelId)
          this.vault.set(editKey(id), JSON.stringify({
            client: account.client, tokens: token, channelId,
          }));
      })
      .catch(error => {
        if (!controller.signal.aborted)
          this.editErrors.set(id, error instanceof CoreError ? error.message :
            "Editing permission could not be granted. Your read-only connection is unchanged.");
      })
      .finally(() => {
        if (this.editAttempts.get(id) === controller) this.editAttempts.delete(id);
      });
    return this.state();
  }

  cancelAll() {
    for (const controller of this.retentionControllers.values()) controller.abort();
    this.retentionControllers.clear();
    for (const controller of this.audienceControllers.values()) controller.abort();
    this.audienceControllers.clear();
    for (const controller of this.auditControllers.values()) controller.abort();
    this.auditControllers.clear();
    for (const controller of this.reachControllers.values()) controller.abort();
    this.reachControllers.clear();
    this.reachJobs.clear();
    this.reachRefreshes.clear();
    for (const job of this.syncs.values()) job.controller.abort();
    this.syncs.clear();
    for (const controller of this.attempts.values()) controller.abort();
    this.attempts.clear();
    for (const controller of this.editAttempts.values()) controller.abort();
    this.editAttempts.clear();
    this.errors.clear();
    this.editErrors.clear();
  }
  cancel() {
    const id = this.workspace();
    this.attempts.get(id)?.abort();
    this.attempts.delete(id);
    this.errors.delete(id);
    return this.state();
  }
  disconnect() {
    const id = this.workspace();
    this.cancel();
    this.syncs.get(id)?.controller.abort();
    this.reachControllers.get(id)?.abort();
    this.retentionControllers.get(id)?.abort();
    this.audienceControllers.get(id)?.abort();
    this.auditControllers.get(id)?.abort();
    this.editAttempts.get(id)?.abort();
    this.editAttempts.delete(id);
    this.editErrors.delete(id);
    this.vault.delete(editKey(id));
    this.vault.delete(key(id));
    this.store.transaction(() => {
      const remove = this.store.db.prepare("DELETE FROM settings WHERE key=?");
      remove.run(cacheKey(id));
      // Checking comments was a choice made for this connection.
      remove.run(CHECKS + id);
    });
    return this.state();
  }
  private async access(id: string, analytics = false) {
    const saved = this.vault.get(key(id));
    if (!saved)
      throw new CoreError("INVALID_INPUT", "Connect to YouTube first.");
    const account = z
      .object({ client: desktopClient, tokens })
      .parse(JSON.parse(saved));
    const controller = new AbortController();
    let access = account.tokens;
    if (access.expiresAt <= Date.now() + 60000) {
      access = await exchange(
        account.client,
        { grant_type: "refresh_token", refresh_token: access.refresh_token },
        controller.signal,
        this.transport,
        access.scopes,
      );
      if (!this.vault.has(key(id)) || this.vault.get(key(id)) !== saved)
        throw new CoreError(
          "CANCELLED",
          "The channel connection changed. Try again.",
        );
      this.vault.set(key(id), JSON.stringify({ ...account, tokens: access }));
    }
    if (analytics && !access.scopes.includes(ANALYTICS_SCOPE))
      throw new CoreError(
        "REMOTE_ERROR",
        "Daily analytics needs an additional read-only permission. Disconnect and reconnect YouTube in Settings, granting both requested permissions.",
      );
    return access.access_token;
  }
  async sync(
    transport: Transport = this.transport,
    guard: () => void = () => {},
  ) {
    const id = this.workspace();
    const access = await this.access(id);
    const parsed = channels.safeParse(
      await googleJSON(
        "https://www.googleapis.com/youtube/v3/channels?part=snippet%2Cstatistics&mine=true",
        {
          headers: { Authorization: `Bearer ${access}` },
        },
        transport,
      ),
    );
    if (!parsed.success)
      throw new CoreError(
        "REMOTE_ERROR",
        "Google returned invalid channel data. Your saved snapshot is preserved.",
      );
    const result = parsed.data;
    if (result.items.length !== 1)
      throw new CoreError(
        "REMOTE_ERROR",
        "Google did not return exactly one YouTube channel. Connect again using the Google account or Brand Account for this channel.",
      );
    const channel = result.items[0]!;
    const snapshot: ChannelSnapshot = channelSnapshot.parse({
      id: channel.id,
      title: channel.snippet.title,
      views: channel.statistics.viewCount ?? null,
      subscribers: channel.statistics.hiddenSubscriberCount
        ? null
        : (channel.statistics.subscriberCount ?? null),
      videos: channel.statistics.videoCount ?? null,
      syncedAt: new Date().toISOString(),
      ...(channel.snippet.publishedAt
        ? { createdAt: channel.snippet.publishedAt }
        : {}),
    });
    const previous = channelSnapshot
      .nullable()
      .parse(this.store.setting(cacheKey(id), null));
    if (previous && previous.id !== snapshot.id)
      throw new CoreError(
        "REMOTE_ERROR",
        "The connected channel changed. Disconnect and reconnect to confirm the new channel.",
      );
    if (this.workspace() !== id || !this.vault.has(key(id)))
      throw new CoreError(
        "CANCELLED",
        "The selected channel changed. Sync again.",
      );
    guard();
    this.store.transaction(() =>
      this.store.db
        .prepare(
          "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(cacheKey(id), JSON.stringify(snapshot)),
    );
    this.errors.delete(id);
    return this.state();
  }

  async syncDaily(input: DailySyncInput) {
    const range = dailySyncInput.parse(input);
    const id = this.workspace();
    const token = await this.access(id, true);
    await this.sync();
    const channel = this.state().snapshot!;
    const data = await dailyReport(token, channel.id, range, this.transport);
    if (this.workspace() !== id)
      throw new CoreError(
        "CANCELLED",
        "The workspace changed. Sync again in the intended workspace.",
      );
    return new Reports(this.store).saveYouTube(data!, {
      channelName: channel.title.slice(0, 100),
      channelId: channel.id,
      source: "youtube-daily",
      fileName: "YouTube daily analytics",
      periodStart: data!.rows[0]!.date,
      periodEnd: data!.rows.at(-1)!.date,
    });
  }
  /** Public metadata reads using the connected account's existing read-only access. */
  async publicReader(): Promise<PublicReader> {
    const id = this.workspace();
    const { connected, snapshot } = this.state();
    if (!connected || !snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own YouTube channel before checking other channels.");
    const token = await this.access(id);
    const assertCurrent = () => {
      if (this.workspace() !== id || !this.state().connected || this.state().snapshot?.id !== snapshot.id)
        throw new CoreError("CANCELLED", "The selected channel changed. Results discarded.");
    };
    assertCurrent();
    return {
      ownChannelId: snapshot.id,
      assertCurrent,
      thumbnail: async (videoId) => {
        const image = await this.thumbnailBytes(videoId);
        return image && this.fingerprint(image);
      },
      get: (resource, params) => googleJSON(
        `https://www.googleapis.com/youtube/v3/${resource}?${new URLSearchParams(params)}`,
        { headers: { Authorization: `Bearer ${token}` } }, this.transport,
      ),
    };
  }
  /** A deliberate, user-triggered vidIQ-style discovery search, not background polling.
   * A conservative daily allowance protects the shared YouTube API quota.
   */
  async research(input: unknown) {
    const { query } = researchInput.parse(input);
    const id = this.workspace();
    const connection = this.state();
    if (!connection.connected || !connection.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own YouTube channel before researching topics.");
    const token = await this.access(id);
    if (this.workspace() !== id)
      throw new CoreError("CANCELLED", "Channel changed. Search cancelled.");
    reserveSearch(this.store, id);
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.search = new URLSearchParams({
      part: "snippet",
      type: "video",
      q: query,
      maxResults: "10",
      order: "relevance",
      safeSearch: "moderate",
    }).toString();
    const search = searchResponse.safeParse(await googleJSON(
      url.href, { headers: { Authorization: `Bearer ${token}` } }, this.transport,
    ));
    if (!search.success)
      throw new CoreError("REMOTE_ERROR", "YouTube returned invalid search metadata. No results were saved.");
    const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    detailsUrl.search = new URLSearchParams({
      part: "statistics",
      id: search.data.items.map((item) => item.id.videoId).join(","),
    }).toString();
    const details = search.data.items.length
      ? videosResponse.safeParse(await googleJSON(
          detailsUrl.href, { headers: { Authorization: `Bearer ${token}` } }, this.transport,
        ))
      : videosResponse.safeParse({ items: [] });
    if (!details.success)
      throw new CoreError("REMOTE_ERROR", "YouTube returned invalid video statistics. No results were saved.");
    if (this.workspace() !== id || !this.state().connected ||
        this.state().snapshot?.id !== connection.snapshot.id)
      throw new CoreError("CANCELLED", "Channel changed during research. Results discarded.");
    return combineResearchResults(query, search.data, details.data,
      new Date().toISOString(), searchesLeft(this.store, id));
  }
  /** Turns a JPEG into a short fingerprint. Set by the app, which has an image decoder. */
  fingerprint: (image: Buffer) => string | null = () => null;
  /** Public thumbnails come from one fixed address and cost no API quota. */
  private async thumbnailBytes(videoId: string): Promise<Buffer | null> {
    const response = await this.transport(
      `https://i.ytimg.com/vi/${optimizationRequest.parse({ videoId }).videoId}/mqdefault.jpg`,
      { redirect: "error", signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/jpeg")) return null;
    const raw = Buffer.from(await response.arrayBuffer());
    return raw.length && raw.length <= 180000 && raw[0] === 0xff && raw[1] === 0xd8 ? raw : null;
  }
  /** A fixed-origin, size-bounded thumbnail bridge keeps remote images out of the renderer.
   * Only the authenticated channel's cached uploads are eligible.
   */
  async ownVideoThumbnail(input: unknown): Promise<string | null> {
    const { videoId } = optimizationRequest.parse(input);
    const workspace = this.workspace();
    const connection = this.state();
    if (!connection.connected || !connection.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own YouTube channel first.");
    const history = this.history();
    if (history?.channelId !== connection.snapshot.id ||
        !history.uploads?.rows.some(row => row.id === videoId))
      throw new CoreError("INVALID_INPUT", "This is not one of your channel's synced uploads.");
    try {
      const raw = await this.thumbnailBytes(videoId);
      if (!raw) return null;
      if (this.workspace() !== workspace || this.state().snapshot?.id !== connection.snapshot.id)
        throw new CoreError("CANCELLED", "Channel changed while loading the thumbnail.");
      return `data:image/jpeg;base64,${raw.toString("base64")}`;
    } catch (error) {
      if (error instanceof CoreError) throw error;
      return null; // Keep the feed functional when thumbnail CDN is unavailable.
    }
  }

  /** Fetch current snippet only for an upload in this authenticated channel.
   * No write scope is needed and no content is modified.
   */
  async optimizeVideo(input: unknown) {
    const { videoId } = optimizationRequest.parse(input);
    const workspace = this.workspace();
    const connection = this.state();
    if (!connection.connected || !connection.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own YouTube channel first.");
    const own = this.history();
    if (!own || own.channelId !== connection.snapshot.id ||
        !own.uploads?.rows.some(row => row.id === videoId))
      throw new CoreError("INVALID_INPUT", "Choose a video from your connected channel's synced uploads.");
    const token = await this.access(workspace);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.search = new URLSearchParams({ part: "snippet", id: videoId }).toString();
    const response = z.object({
      items: z.array(z.object({
        id: optimizationRequest.shape.videoId,
        snippet: z.object({
          channelId: z.string(),
          title: z.string().min(1).max(100),
          description: z.string().max(5000),
          tags: z.array(z.string().min(1).max(500)).max(500).optional(),
        }),
      })).max(1),
    }).safeParse(await googleJSON(url.href,
      { headers: { Authorization: `Bearer ${token}` } }, this.transport));
    if (!response.success || response.data.items.length !== 1 ||
        response.data.items[0]!.id !== videoId ||
        response.data.items[0]!.snippet.channelId !== connection.snapshot.id)
      throw new CoreError("REMOTE_ERROR", "YouTube did not return metadata for this owned video.");
    if (this.workspace() !== workspace || !this.state().connected ||
        this.state().snapshot?.id !== connection.snapshot.id)
      throw new CoreError("CANCELLED", "Channel changed while reviewing metadata.");
    const snippet = response.data.items[0]!.snippet;
    return optimizationResult.parse({
      videoId, channelId: snippet.channelId, title: snippet.title,
      description: snippet.description, tags: snippet.tags ?? [],
      fetchedAt: new Date().toISOString(),
    });
  }
  /** What an AI provider may read for one owned video, based on its current metadata. */
  async suggestionContext(input: unknown): Promise<{ context: SuggestionContext; check: () => void }> {
    const { original, instructions, transcript } = suggestInput.parse(input);
    const workspace = this.workspace();
    const live = await this.optimizeVideo({ videoId: original.videoId });
    if (live.channelId !== original.channelId || live.title !== original.title ||
        live.description !== original.description || JSON.stringify(live.tags) !== JSON.stringify(original.tags))
      throw new CoreError("INVALID_INPUT",
        "This video changed on YouTube. Refresh its recommendations, then ask for suggestions again.");
    return {
      context: {
        title: live.title, description: live.description, tags: live.tags,
        otherTitles: (this.history()?.uploads?.rows ?? []).filter(row => row.id !== live.videoId)
          .slice(0, 10).map(row => row.title.slice(0, 100)),
        missingSections: missingSections(live.description, this.store.descriptionRules()),
        transcript, instructions,
      },
      check: () => {
        if (this.workspace() !== workspace || this.state().snapshot?.id !== live.channelId)
          throw new CoreError("CANCELLED", "The channel changed, so these suggestions were discarded.");
      },
    };
  }

  /** Read current metadata for many owned uploads. Costs one quota unit per 50 videos. */
  async reviewChannelMetadata(input: unknown): Promise<ChannelReview> {
    const { videos: depth } = reviewChannelInput.parse(input);
    const workspace = this.workspace();
    const connection = this.state();
    const channel = connection.snapshot?.id;
    if (!connection.connected || !channel)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own YouTube channel first.");
    const history = this.history();
    const all = history?.channelId === channel
      ? (history.uploads?.rows ?? []).map(row => row.id).filter(id => optimizationRequest.shape.videoId.safeParse(id).success) : [];
    if (!all.length)
      throw new CoreError("INVALID_INPUT", "Sync your channel's uploads in Dashboard first.");
    const ids = all.slice(0, depth);
    const token = await this.access(workspace);
    const found = new Map<string, ChannelReview["videos"][number]>();
    for (let start = 0; start < ids.length; start += 50) {
      const batch = ids.slice(start, start + 50);
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.search = new URLSearchParams({
        part: "snippet", id: batch.join(","), maxResults: "50",
        fields: "items(id,snippet(channelId,title,description,tags))",
      }).toString();
      const response = z.object({ items: z.array(z.object({
        id: z.string(),
        snippet: z.object({
          channelId: z.string(), title: z.string(), description: z.string().default(""),
          tags: z.array(z.string()).default([]),
        }),
      })).max(50).default([]) }).safeParse(await googleJSON(url.href,
        { headers: { Authorization: `Bearer ${token}` } }, this.transport));
      if (!response.success)
        throw new CoreError("REMOTE_ERROR", "YouTube returned invalid video data. Nothing was changed.");
      if (this.workspace() !== workspace || this.state().snapshot?.id !== channel)
        throw new CoreError("CANCELLED", "Channel changed while reviewing videos.");
      for (const { id, snippet } of response.data.items) {
        const video = optimizationResult.safeParse({
          videoId: id, channelId: snippet.channelId, title: snippet.title,
          description: snippet.description, tags: snippet.tags, fetchedAt: new Date().toISOString(),
        });
        // Anything unexpected is counted as unavailable instead of being reviewed.
        if (video.success && batch.includes(id) && video.data.channelId === channel) found.set(id, video.data);
      }
    }
    return {
      videos: ids.flatMap(id => found.get(id) ?? []),
      unavailable: ids.length - found.size, total: all.length,
    };
  }

  /** Verified updates made from this workspace, newest first. Reads local records only. */
  metadataChanges(): MetadataChange[] {
    const workspace = this.workspace();
    const channel = this.state().snapshot?.id;
    const prefix = `youtube-metadata-audit:${workspace}:`;
    const values = z.object({ title: z.string(), description: z.string(), tags: z.array(z.string()) });
    const meta = z.object({
      videoId: z.string(), channelId: z.string(), at: z.iso.datetime(),
      approvedFields: approvedMetadataUpdate.shape.approvedFields,
    });
    const records = this.store.db.prepare("SELECT key,value FROM settings WHERE substr(key,1,?)=? AND key LIKE '%:meta'")
      .all(prefix.length, prefix).flatMap(row => {
        const record = meta.safeParse(JSON.parse(String(row.value)));
        return record.success && record.data.channelId === channel
          ? [{ ...record.data, id: String(row.key).slice(prefix.length, -":meta".length) }] : [];
      })
      .sort((a, b) => b.at.localeCompare(a.at));
    const changes = records.slice(0, 50)
      .flatMap(({ id, videoId, at, approvedFields }) => {
        const before = values.safeParse(this.store.setting(`${prefix}${id}:before`, null));
        const after = values.safeParse(this.store.setting(`${prefix}${id}:after`, null));
        if (!before.success || !after.success) return [];
        const text = (value: string | string[]) => Array.isArray(value) ? value.join(", ") : value;
        return [{ id, videoId, at, fields: approvedFields.map(field => ({
          field, before: text(before.data[field]), after: text(after.data[field]),
        })) }];
      });
    return channel ? readChangeResults(this.store, channel, changes, records, change => change.id) : [];
  }
  /** Saved Reach and Retention facts for this channel's uploads. Reads local records only. */
  evidence(): ChannelEvidence {
    const workspace = this.workspace();
    const channel = this.state().snapshot?.id ?? new History(this.store).load(workspace)?.channelId;
    return channel ? readEvidence(this.store, channel) : { reach: null, curves: 0, videos: [] };
  }
  private async editingAccess(id: string, expectedChannel: string) {
    const stored = this.vault.get(editKey(id));
    if (!stored)
      throw new CoreError("INVALID_INPUT", "Grant YouTube editing permission before applying an approved change.");
    const account = z.object({
      client: desktopClient, tokens, channelId: channelSnapshot.shape.id,
    }).parse(JSON.parse(stored));
    if (account.channelId !== expectedChannel || !account.tokens.scopes.includes(EDIT_SCOPE))
      throw new CoreError("INVALID_INPUT", "Editing permission does not belong to this channel.");
    let token = account.tokens;
    if (token.expiresAt <= Date.now() + 60000) {
      token = await exchange(account.client, {
        grant_type: "refresh_token", refresh_token: token.refresh_token,
      }, new AbortController().signal, this.transport, token.scopes);
      if (this.vault.get(editKey(id)) !== stored)
        throw new CoreError("CANCELLED", "Editing authorization changed. No update was submitted.");
      this.vault.set(editKey(id), JSON.stringify({ ...account, tokens: token }));
    }
    if (!token.scopes.includes(EDIT_SCOPE))
      throw new CoreError("INVALID_INPUT", "Editing permission was not granted.");
    return token.access_token;
  }

  /** Only exact, approved edits for videos belonging to the current channel.
   * No implicit retries after an uncertain write.
   */
  async applyApprovedMetadata(input: unknown) {
    const approval = approvedMetadataUpdate.parse(input);
    const workspace = this.workspace();
    const channel = this.state().snapshot?.id;
    if (!channel || !this.state().connected || approval.original.channelId !== channel)
      throw new CoreError("INVALID_INPUT", "Approved changes do not belong to the connected channel.");
    const history = this.history();
    if (!history || history.channelId !== channel ||
        !history.uploads?.rows.some(v => v.id === approval.original.videoId))
      throw new CoreError("INVALID_INPUT", "This video is not in your connected channel's uploads.");
    const bearer = await this.editingAccess(workspace, channel);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.search = new URLSearchParams({
      part: "snippet", id: approval.original.videoId,
    }).toString();
    const responseSchema = z.object({
      items: z.array(z.object({
        id: optimizationRequest.shape.videoId,
        snippet: z.object({
          channelId: channelSnapshot.shape.id,
          title: z.string().min(1).max(100),
          description: z.string().max(5000),
          tags: z.array(z.string().min(1).max(500)).max(500).optional(),
          categoryId: z.string().regex(/^[0-9]+$/),
          defaultLanguage: z.string().max(35).optional(),
          defaultAudioLanguage: z.string().max(35).optional(),
        }),
      })).max(1),
    });
    const fresh = responseSchema.safeParse(await googleJSON(url.href,
      { headers: { Authorization: `Bearer ${bearer}` } }, this.transport));
    const original = approval.original;
    if (!fresh.success || fresh.data.items.length !== 1 ||
        fresh.data.items[0]!.id !== original.videoId ||
        fresh.data.items[0]!.snippet.channelId !== channel)
      throw new CoreError("REMOTE_ERROR", "The current owned video metadata could not be verified. No changes were sent.");
    const snippet = fresh.data.items[0]!.snippet;
    if (snippet.title !== original.title ||
        snippet.description !== original.description ||
        JSON.stringify(snippet.tags ?? []) !== JSON.stringify(original.tags))
      throw new CoreError("INVALID_INPUT", "The video has changed since these recommendations loaded. Refresh before applying edits.");
    if (this.workspace() !== workspace || !this.state().connected ||
        this.state().snapshot?.id !== channel)
      throw new CoreError("CANCELLED", "Channel changed. No edits were sent.");
    const proposed = approval.proposed;
    const safeBody = {
      id: original.videoId,
      snippet: {
        title: proposed.title,
        description: proposed.description,
        tags: proposed.tags,
        categoryId: snippet.categoryId,
        ...(snippet.defaultLanguage ? { defaultLanguage: snippet.defaultLanguage } : {}),
        ...(snippet.defaultAudioLanguage ? { defaultAudioLanguage: snippet.defaultAudioLanguage } : {}),
      },
    };
    // A single write. Never silently replay an uncertain PUT.
    try {
      const result = await googleJSON(
        "https://www.googleapis.com/youtube/v3/videos?part=snippet",
        { method: "PUT", headers: {
          Authorization: `Bearer ${bearer}`, "Content-Type": "application/json",
        }, body: JSON.stringify(safeBody) }, this.transport,
      );
      const accepted = z.object({ id: optimizationRequest.shape.videoId }).safeParse(result);
      if (!accepted.success || accepted.data.id !== original.videoId)
        throw new Error("Uncertain update response");
    } catch {
      throw new CoreError("REMOTE_ERROR",
        "The update could not be confirmed. Check the video on YouTube before trying again; Creator Desk will not automatically retry.");
    }
    let verification;
    try {
      verification = responseSchema.parse(await googleJSON(url.href, {
        headers: { Authorization: `Bearer ${bearer}` },
      }, this.transport));
    } catch {
      throw new CoreError("REMOTE_ERROR",
        "YouTube accepted the request but readback failed. Check the video directly before making another edit.");
    }
    const confirmed = verification.items[0];
    if (!confirmed || confirmed.id !== original.videoId ||
        confirmed.snippet.channelId !== channel ||
        confirmed.snippet.title !== proposed.title ||
        confirmed.snippet.description !== proposed.description ||
        JSON.stringify(confirmed.snippet.tags ?? []) !== JSON.stringify(proposed.tags))
      throw new CoreError("REMOTE_ERROR",
        "YouTube's returned metadata does not match the approved changes. Inspect the video before retrying.");
    if (this.workspace() !== workspace || this.state().snapshot?.id !== channel)
      throw new CoreError("CANCELLED",
        "The channel changed after YouTube accepted the update. Verify directly on YouTube.");
    // Append-only database audit split into small rows. Database-backed backups
    // preserve full before/after descriptions without the 10 KB setting cap.
    const auditId = randomUUID();
    const prefix = `youtube-metadata-audit:${workspace}:${auditId}`;
    this.store.transaction(() => {
      const write = this.store.db.prepare("INSERT INTO settings(key,value) VALUES(?,?)");
      write.run(`${prefix}:before`, JSON.stringify({
        title: original.title, description: original.description, tags: original.tags,
      }));
      write.run(`${prefix}:after`, JSON.stringify(proposed));
      write.run(`${prefix}:meta`, JSON.stringify({
        videoId: original.videoId, channelId: channel,
        approvedFields: approval.approvedFields,
        at: new Date().toISOString(), result: "verified",
      }));
    });
    return optimizationResult.parse({
      videoId: original.videoId, channelId: channel,
      title: confirmed.snippet.title, description: confirmed.snippet.description,
      tags: confirmed.snippet.tags ?? [], fetchedAt: new Date().toISOString(),
    });
  }
  commentsInbox() {
    const workspace = this.workspace();
    const state = this.state();
    if (!state.connected || !state.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your channel to see its comments.");
    const snapshot = readInbox(this.store.db, workspace);
    return snapshot?.channelId === state.snapshot.id ? snapshot : null;
  }

  private commentsConnection() {
    const workspace = this.workspace();
    const state = this.state();
    if (!state.connected || !state.snapshot)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own channel first.");
    const channelId = state.snapshot.id;
    const check = () => {
      const now = this.state();
      if (this.workspace() !== workspace || !now.connected || now.snapshot?.id !== channelId)
        throw new CoreError("CANCELLED", "Channel changed. Existing comment history was preserved.");
    };
    return { workspace, channelId, check };
  }

  /** Reads consecutive pages of one comments resource, up to a fixed page limit. */
  private async commentPages<T extends { nextPageToken?: string | undefined }>(
    resource: "commentThreads" | "comments", query: Record<string, string>,
    schema: z.ZodType<T>, limit: number, workspace: string, channelId: string, signal?: AbortSignal,
  ): Promise<{ pages: T[]; complete: boolean }> {
    let token = await this.access(workspace);
    let elevated = false;
    const pages: T[] = [];
    const seenTokens = new Set<string>();
    let next: string | undefined;
    do {
      const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
      url.search = new URLSearchParams({ ...query, ...(next ? { pageToken: next } : {}) }).toString();
      const read = () => googleJSON(url.href,
        { headers: { Authorization: `Bearer ${token}` }, ...(signal ? { signal } : {}) }, this.transport);
      let raw: unknown;
      try {
        raw = await read();
      } catch (error) {
        // Only retry a denied read if the owner already opted in to the
        // separate, broader editing grant for this very channel. Never
        // prompt for or silently request elevated permissions.
        const denied = error instanceof GoogleError && error.status === 403 &&
          ["forbidden", "insufficientpermissions", "permission_denied"]
            .includes(error.reason.toLowerCase());
        if (!denied || elevated || !this.vault.has(editKey(workspace))) throw error;
        token = await this.editingAccess(workspace, channelId);
        elevated = true;
        raw = await read();
      }
      const response = schema.safeParse(raw);
      if (!response.success)
        throw new CoreError("REMOTE_ERROR", "YouTube returned invalid comment data. Your inbox was preserved.");
      pages.push(response.data);
      next = response.data.nextPageToken;
      if (next && seenTokens.has(next))
        throw new CoreError("REMOTE_ERROR", "YouTube repeated a comments page. Your inbox was preserved.");
      if (next) seenTokens.add(next);
    } while (next && pages.length < limit);
    return { pages, complete: !next };
  }

  async refreshComments(input: RefreshCommentsInput = { threads: 100 }, signal?: AbortSignal) {
    const { threads } = refreshCommentsInput.parse(input);
    const { workspace, channelId, check } = this.commentsConnection();
    const { pages, complete } = await this.commentPages("commentThreads", {
      part: "snippet,replies", allThreadsRelatedToChannelId: channelId,
      textFormat: "plainText", order: "time", maxResults: "50",
    }, threadPage, threads / 50, workspace, channelId, signal);
    check();
    return this.store.transaction(() => {
      check();
      // Read here, not before the download, so reviews made meanwhile are kept.
      const result = parseThreads(pages, channelId, this.commentsInbox(), complete, new Date().toISOString());
      writeInbox(this.store.db, workspace, result);
      return result;
    });
  }

  /** Reads every reply in one saved thread, up to 500. Nothing is posted. */
  async commentReplies(input: unknown): Promise<ThreadReplies> {
    const { id } = commentIdInput.parse(input);
    const { workspace, channelId, check } = this.commentsConnection();
    const before = this.inboxItem(id);
    let result;
    try {
      result = await this.commentPages("comments", {
        part: "snippet", parentId: before.commentId, textFormat: "plainText", maxResults: "100",
      }, replyPage, 5, workspace, channelId);
    } catch (error) {
      if (error instanceof GoogleError && error.status === 404)
        throw new CoreError("NOT_FOUND", "YouTube no longer has this conversation. Refresh comments to update your inbox.");
      throw error;
    }
    check();
    const { replies, response } = parseReplies(result.pages, channelId, result.complete);
    const inbox = this.store.transaction(() => {
      check();
      const current = this.inboxItem(id);
      // A refresh that finished meanwhile may describe a newer conversation.
      if (current.updatedAt !== before.updatedAt || current.replyCount !== before.replyCount)
        throw new CoreError("CANCELLED", "This conversation changed while its replies loaded. Try again.");
      const snapshot = this.commentsInbox()!;
      const next = inboxSnapshot.parse({ ...snapshot, items: snapshot.items.map(item => item.id === id
        ? { ...item, response, ...(!result.complete ? {} : { repliesCheckedAt: new Date().toISOString() }) }
        : item) });
      writeInbox(this.store.db, workspace, next);
      return next;
    });
    return { inbox, replies, complete: result.complete };
  }

  /** Only what an AI provider needs to draft a reply. No names, IDs or credentials. */
  async replyContext(input: unknown): Promise<{ context: ReplyContext; thread: ThreadReplies | null }> {
    const { threadId, instructions } = draftReplyInput.parse(input);
    const item = this.inboxItem(threadId);
    const thread = item.replyCount > 0 ? await this.commentReplies({ id: threadId }) : null;
    return { thread, context: {
      video: this.history()?.uploads?.rows.find(video => video.id === item.videoId)?.title ?? null,
      comment: item.text,
      replies: (thread?.replies ?? []).slice(-10).map(reply => ({
        from: reply.fromChannel ? "channel" as const : "viewer" as const, text: reply.text.slice(0, 500),
      })),
      instructions,
    } };
  }

  private inboxItem(id: string) {
    const item = this.commentsInbox()?.items.find(entry => entry.id === id);
    if (!item) throw new CoreError("NOT_FOUND", "That comment isn't in this channel's inbox.");
    return item;
  }

  /** Link to the exact comment, built only from a saved inbox entry. */
  commentURL(input: unknown): string {
    const item = this.inboxItem(commentIdInput.parse(input).id);
    if (!item.videoId)
      throw new CoreError("INVALID_INPUT", "This comment isn't attached to a video.");
    const url = new URL("https://www.youtube.com/watch");
    url.search = new URLSearchParams({ v: item.videoId, lc: item.commentId }).toString();
    return url.href;
  }

  markComments(input: unknown) {
    const { ids, unread } = markCommentsInput.parse(input);
    const { workspace } = this.commentsConnection();
    return this.store.transaction(() => {
      const chosen = new Set(ids);
      const snapshot = this.commentsInbox();
      const known = new Set(snapshot?.items.map(item => item.id));
      if (!snapshot || ids.some(id => !known.has(id)))
        throw new CoreError("NOT_FOUND", "That comment isn't in this channel's inbox.");
      const next = inboxSnapshot.parse({ ...snapshot, items: snapshot.items.map(item =>
        chosen.has(item.id) ? { ...item, unread } : item) });
      writeInbox(this.store.db, workspace, next);
      return next;
    });
  }

  async syncUploads() {
    const id = this.workspace();
    const token = await this.access(id);
    await this.sync();
    const channel = this.state().snapshot!;
    const playlist = await this.uploadsPlaylist(
      token,
      channel.id,
      this.transport,
    );
    const data = await uploadReport(
      token,
      playlist,
      channel.id,
      this.transport,
    );
    if (this.workspace() !== id)
      throw new CoreError(
        "CANCELLED",
        "The workspace changed. Sync again in the intended workspace.",
      );
    return new Reports(this.store).saveYouTube(data, {
      channelName: channel.title.slice(0, 100),
      channelId: channel.id,
      source: "youtube-uploads",
      fileName: "YouTube uploads (cumulative views)",
      periodStart: null,
      periodEnd: null,
    });
  }
  private async uploadsPlaylist(
    token: string,
    channelId: string,
    transport: Transport,
  ) {
    const url = new URL("https://www.googleapis.com/youtube/v3/channels");
    url.search = new URLSearchParams({
      part: "contentDetails",
      id: channelId,
    }).toString();
    const response = z
      .object({
        items: z
          .array(
            z.object({
              id: z.literal(channelId),
              contentDetails: z.object({
                relatedPlaylists: z.object({
                  uploads: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
                }),
              }),
            }),
          )
          .length(1),
      })
      .safeParse(
        await googleJSON(
          url.href,
          { headers: { Authorization: `Bearer ${token}` } },
          transport,
        ),
      );
    if (!response.success)
      throw new CoreError(
        "REMOTE_ERROR",
        "YouTube did not return the channel uploads playlist.",
      );
    return response.data.items[0]!.contentDetails.relatedPlaylists.uploads;
  }
  history() {
    return new History(this.store).load(this.workspace());
  }
  cancelSync() {
    this.syncs.get(this.workspace())?.controller.abort();
    this.reachControllers.get(this.workspace())?.abort();
    return null;
  }
  async syncHistory() {
    const id = this.workspace();
    if (this.syncs.has(id))
      throw new CoreError(
        "INVALID_INPUT",
        "Channel history is already syncing.",
      );
    const job = {
      controller: new AbortController(),
      message: "Reading channel details…",
    };
    this.syncs.set(id, job);
    const check = () => {
      if (
        job.controller.signal.aborted ||
        this.workspace() !== id ||
        !this.vault.has(key(id))
      )
        throw new CoreError(
          "CANCELLED",
          "Sync stopped. Your previous channel history is unchanged.",
        );
    };
    const transport: Transport = async (url, init) => {
      check();
      const response = await this.transport(url, {
        ...init,
        signal: init.signal
          ? AbortSignal.any([init.signal, job.controller.signal])
          : job.controller.signal,
      });
      check();
      return response;
    };
    try {
      const token = await this.access(id, true);
      check();
      await this.sync(transport, check);
      check();
      const channel = this.state().snapshot!;
      const created = channel.createdAt?.slice(0, 10) ?? "2005-01-01";
      const endDate = new Date(Date.now() - 86400000)
        .toISOString()
        .slice(0, 10);
      const startDate = created > endDate ? endDate : created;
      const daily = await historicalDaily(
        token,
        channel.id,
        startDate,
        endDate,
        transport,
        (message) => {
          job.message = message;
        },
      );
      job.message = "Reading the full video library…";
      const playlist = await this.uploadsPlaylist(token, channel.id, transport);
      const uploads = await uploadReport(
        token,
        playlist,
        channel.id,
        transport,
        true,
      );
      check();
      job.message = "Saving channel history…";
      return new History(this.store).save(
        id,
        channel.id,
        channel.title,
        startDate,
        endDate,
        daily,
        uploads,
      );
    } catch (error) {
      check();
      throw error;
    } finally {
      if (this.syncs.get(id) === job) this.syncs.delete(id);
    }
  }
  private runReach<T>(
    operation: (context: {
      id: string;
      channel: ChannelSnapshot;
      token: string;
      transport: Transport;
      guard: () => void;
      reporting: Reporting;
    }) => Promise<T>,
  ) {
    const id = this.workspace();
    if (this.reachControllers.has(id))
      throw new CoreError(
        "INVALID_INPUT",
        "Reach is already refreshing for this channel.",
      );
    const controller = new AbortController();
    this.reachControllers.set(id, controller);
    let account: string | null = null;
    const check = () => {
      if (controller.signal.aborted)
        throw new CoreError(
          "CANCELLED",
          "Reach refresh stopped. Saved reach history is unchanged.",
        );
      if (
        this.workspace() !== id ||
        !this.vault.has(key(id)) ||
        (account !== null && this.vault.get(key(id)) !== account)
      )
        throw new CoreError(
          "CANCELLED",
          "The selected channel changed. Reporting setup stopped.",
        );
    };
    const transport: Transport = async (url, init) => {
      check();
      const response = await this.transport(url, {
        ...init,
        signal: init.signal
          ? AbortSignal.any([init.signal, controller.signal])
          : controller.signal,
      });
      check();
      return response;
    };
    return (async () => {
      const token = await this.access(id, true);
      account = this.vault.get(key(id));
      check();
      await this.sync(transport, check);
      check();
      return operation({
        id,
        channel: this.state().snapshot!,
        token,
        transport,
        guard: check,
        reporting: new Reporting(token, transport, check),
      });
    })().finally(() => {
      if (this.reachControllers.get(id) === controller)
        this.reachControllers.delete(id);
    });
  }

  /** Read saved curves without network access, including after disconnect.
   * Workspace-scoped cache keys still prevent cross-workspace reads. A connected
   * channel snapshot must agree with the requested identity.
   */
  retention(input: RetentionQuery) {
    const query = retentionQuery.parse(input);
    const workspaceId = this.workspace();
    const channel = this.state().snapshot;
    if (channel && query.channelId !== channel.id) {
      throw new CoreError("INVALID_INPUT", "Choose a video from the selected YouTube channel.");
    }
    // If a connection is active but has not yet established its channel,
    // require a fresh snapshot before exposing a previous channel's history.
    if (this.vault.has(key(workspaceId)) && !channel) {
      throw new CoreError("INVALID_INPUT", "Sync the connected YouTube channel before opening retention history.");
    }
    return new RetentionCache(this.store).read(query);
  }

  cancelRetention() {
    this.retentionControllers.get(this.workspace())?.abort();
    return null;
  }

  async syncRetention(input: RetentionQuery) {
    const query = retentionQuery.parse(input);
    return this.refreshAnalytics(this.retentionControllers, query.channelId, "Retention",
      (token, transport, signal) => fetchVideoRetention(token, query, transport, signal),
      (points, checked) => new RetentionCache(this.store).save(query, points, checked));
  }
  audience(input: AudienceQuery) {
    const query = audienceQuery.parse(input);
    if (this.state().snapshot?.id !== query.channelId)
      throw new CoreError("INVALID_INPUT", "Sync the connected YouTube channel before opening audience data.");
    return readAudience(this.store, this.workspace(), query);
  }
  cancelAudience() {
    this.audienceControllers.get(this.workspace())?.abort();
    return null;
  }
  async syncAudience(input: AudienceQuery) {
    const query = audienceQuery.parse(input);
    const id = this.workspace();
    return this.refreshAnalytics(this.audienceControllers, query.channelId, "Audience",
      (token, transport, signal) => fetchAudience(token, query, transport, signal),
      (data) => saveAudience(this.store, id, query, data));
  }
  audit(input: AuditQuery): AuditRecord | null {
    const query = auditQuery.parse(input);
    if (this.state().snapshot?.id !== query.channelId)
      throw new CoreError("INVALID_INPUT", "Sync the connected YouTube channel before opening the channel audit.");
    return auditCache.read(this.store, this.workspace(), query);
  }
  /** The most recently refreshed audit of the connected channel, whatever its dates. */
  latestAudit(): AuditRecord | null {
    const channelId = this.state().snapshot?.id;
    return channelId ? auditCache.latest(this.store, this.workspace(), channelId) : null;
  }
  cancelAudit() {
    this.auditControllers.get(this.workspace())?.abort();
    return null;
  }
  async syncAudit(input: AuditQuery): Promise<AuditRecord> {
    const query = auditQuery.parse(input);
    const id = this.workspace();
    return this.refreshAnalytics(this.auditControllers, query.channelId, "Channel audit",
      (token, transport, signal) => fetchAudit(token, query, transport, signal),
      (data) => saveAudit(this.store, id, query, data));
  }
  /** One cancellable refresh per workspace, discarded if the account or channel changes. */
  private async refreshAnalytics<T, R>(
    controllers: Map<string, AbortController>, channelId: string, name: "Retention" | "Audience" | "Channel audit",
    load: (token: string, transport: Transport, signal: AbortSignal) => Promise<T>,
    save: (value: T, checked: () => void) => R,
  ): Promise<R> {
    const id = this.workspace();
    if (controllers.has(id))
      throw new CoreError("INVALID_INPUT", `${name} refresh is already running for this channel.`);
    const channel = this.state().snapshot;
    if (!channel || channel.id !== channelId)
      throw new CoreError("INVALID_INPUT", "Choose data from the selected YouTube channel.");
    const controller = new AbortController();
    controllers.set(id, controller);
    try {
      const token = await this.access(id, true);
      // Refreshing an expired token may update the vault. Capture the active
      // account identity after access, without confusing a refresh for a switch.
      const account = this.vault.get(key(id));
      const checked = () => {
        if (!account || controller.signal.aborted || this.workspace() !== id ||
            this.vault.get(key(id)) !== account || this.state().snapshot?.id !== channel.id)
          throw new CoreError("CANCELLED", `${name} refresh stopped. Previous history is unchanged.`);
      };
      checked();
      // All subsequent transport requests are guarded against account switches.
      const guarded: Transport = async (url, init) => {
        checked();
        const response = await this.transport(url, {
          ...init,
          signal: init.signal
            ? AbortSignal.any([init.signal, controller.signal])
            : controller.signal,
        });
        checked();
        return response;
      };
      let value: T;
      try {
        value = await load(token, guarded, controller.signal);
      } catch (error) {
        // The shared HTTP helper may normalize an aborted request into a
        // transport error. Prefer the actual cancellation/account guard.
        checked();
        throw error;
      }
      checked();
      return save(value, checked);
    } finally {
      if (controllers.get(id) === controller) controllers.delete(id);
    }
  }

  prepareReachJob() {
    const id = this.workspace(),
      pending = this.reachJobs.get(id);
    if (pending) return pending;
    const task = this.runReach((context) =>
      context.reporting.ensureReachJob(),
    ).finally(() => {
      if (this.reachJobs.get(id) === task) this.reachJobs.delete(id);
    });
    this.reachJobs.set(id, task);
    return task;
  }
  reach(input: unknown = {}) {
    const id = this.workspace();
    const channelId =
      this.state().snapshot?.id ??
      new History(this.store).load(id)?.channelId ??
      null;
    return readReachOverview(
      this.store,
      channelId,
      input,
      this.reachControllers.has(id),
    );
  }
  cancelReach() {
    this.reachControllers.get(this.workspace())?.abort();
    return null;
  }
  syncReach() {
    const id = this.workspace(),
      pending = this.reachRefreshes.get(id);
    if (pending) return pending;
    const task = this.runReach(async (context) => {
      const result = await context.reporting.ensureReachJob();
      context.guard();
      const previous = reachSetup
        .nullable()
        .parse(this.store.setting(reachSetupKey(id), null));
      const setup = reachSetup.parse({
        workspaceId: id,
        channelId: context.channel.id,
        jobId: result.job.id,
        jobCreatedAt: result.job.createTime,
        checkedAt:
          previous?.channelId === context.channel.id
            ? previous.checkedAt
            : null,
      });
      const put = () =>
        this.store.db
          .prepare(
            "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          )
          .run(reachSetupKey(id), JSON.stringify(setup));
      this.store.transaction(put);
      await ingestReachReports(
        context.token,
        result.job.id,
        id,
        context.channel.id,
        context.transport,
        new ReachCache(this.store, context.channel.id),
        context.guard,
      );
      context.guard();
      setup.checkedAt = new Date().toISOString();
      this.store.transaction(put);
      return { ...this.reach({}), busy: false };
    }).finally(() => {
      if (this.reachRefreshes.get(id) === task) this.reachRefreshes.delete(id);
    });
    this.reachRefreshes.set(id, task);
    return task;
  }
}
