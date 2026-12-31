import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/main/storage/store";
import { CredentialVault } from "../../src/main/credentials";
import { YouTube } from "../../src/main/youtube/service";
import { type Transport } from "../../src/main/youtube/http";
const stores: Store[] = [];
afterEach(() => {
  for (const s of stores) {
    s.close();
    rmSync(s.root, { recursive: true, force: true });
  }
  stores.length = 0;
});
const client = {
  client_id: "test.apps.googleusercontent.com",
  client_secret: "fixture",
};
const channel = {
  id: "UC1234567890123456789012",
  snippet: { title: "Test channel" },
  statistics: { viewCount: "123", subscriberCount: "45", videoCount: "6" },
};
function setup(transport: Transport) {
  const store = new Store(mkdtempSync(join(tmpdir(), "youtube-")));
  stores.push(store);
  store.create({ name: "First" });
  const vault = new CredentialVault(store.root, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  });
  const youtube = new YouTube(
    store,
    vault,
    async () => {},
    transport,
    async () => ({
      access_token: "access",
      refresh_token: "refresh",
      expiresAt: 0,
      scopes: [],
    }),
  );
  youtube.configure({ installed: client });
  return { store, vault, youtube };
}
async function connect(youtube: YouTube) {
  youtube.connect();
  await new Promise((r) => setTimeout(r, 0));
  expect(youtube.state().connected).toBe(true);
}
it("refreshes access, saves per-workspace snapshots and keeps cached data offline", async () => {
  let offline = false;
  const { store, youtube } = setup(async (url, init) => {
    if (offline) throw new Error("offline");
    if (url.includes("/token"))
      return Response.json({
        access_token: "fresh",
        expires_in: 3600,
        token_type: "Bearer",
      });
    expect(init.headers).toEqual({ Authorization: "Bearer fresh" });
    return Response.json({ items: [channel] });
  });
  await connect(youtube);
  await youtube.sync();
  expect(youtube.state().snapshot?.views).toBe(123);
  offline = true;
  await expect(youtube.sync()).rejects.toThrow("preserved");
  expect(youtube.state().snapshot?.views).toBe(123);
  const first = store.state().selectedWorkspaceId!;
  store.create({ name: "Second" });
  expect(youtube.state().connected).toBe(false);
  expect(youtube.state().snapshot).toBe(null);
  store.select({ id: first });
  expect(youtube.state().snapshot?.title).toBe("Test channel");
  youtube.disconnect();
  expect(youtube.state().snapshot).toBe(null);
  expect(youtube.state().connected).toBe(false);
});
it("preserves hidden metrics and rejects changed channel identities", async () => {
  let changed = false;
  const { youtube } = setup(async (url) =>
    url.includes("/token")
      ? Response.json({
          access_token: "fresh",
          expires_in: 3600,
          token_type: "Bearer",
        })
      : Response.json({
          items: [
            {
              ...channel,
              id: changed ? "UCabcdefghijklmnopqrstuv" : channel.id,
              statistics: {
                ...channel.statistics,
                hiddenSubscriberCount: true,
              },
            },
          ],
        }),
  );
  await connect(youtube);
  await youtube.sync();
  expect(youtube.state().snapshot?.subscribers).toBe(null);
  changed = true;
  await expect(youtube.sync()).rejects.toThrow("channel changed");
  expect(youtube.state().snapshot?.id).toBe(channel.id);
});
it("blocks client replacement while connected and does not expose credentials in state", async () => {
  const { youtube } = setup(async () => Response.json({}));
  await connect(youtube);
  expect(() => youtube.configure({ installed: client })).toThrow("Disconnect");
  expect(JSON.stringify(youtube.state())).not.toMatch(
    /access_token|refresh_token|client_secret/,
  );
});

it("does not save tokens from a cancelled authorization that completes late", async () => {
  const { store, vault } = setup(async () => Response.json({}));
  let complete!: (value: {
    access_token: string;
    refresh_token: string;
    expiresAt: number;
    scopes: string[];
  }) => void;
  const youtube = new YouTube(
    store,
    vault,
    async () => {},
    fetch,
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  youtube.connect();
  expect(youtube.state().pending).toBe(true);
  youtube.cancelAll();
  complete({
    access_token: "late",
    refresh_token: "late",
    expiresAt: 0,
    scopes: [],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(youtube.state().connected).toBe(false);
});

it("validates channel snapshots during backup inspection and preserves them through reopening", async () => {
  const { store, youtube } = setup(async (url) =>
    url.includes("/token")
      ? Response.json({
          access_token: "fresh",
          expires_in: 3600,
          token_type: "Bearer",
        })
      : Response.json({ items: [channel] }),
  );
  await connect(youtube);
  await youtube.sync();
  const { checkDatabase } = await import("../../src/main/storage/schema");
  expect(() => checkDatabase(store.db)).not.toThrow();
  store.close();
  store.open();
  expect(youtube.state().snapshot?.views).toBe(123);
  const cache = `youtube-snapshot-${store.state().selectedWorkspaceId}`;
  store.db
    .prepare("UPDATE settings SET value=? WHERE key=?")
    .run(JSON.stringify({ ...youtube.state().snapshot, views: -1 }), cache);
  expect(() => checkDatabase(store.db)).toThrow();
});

it("requires renewed Analytics consent for legacy connections without destroying tokens", async () => {
  const { youtube } = setup(async () =>
    Response.json({
      access_token: "fresh",
      expires_in: 3600,
      token_type: "Bearer",
    }),
  );
  await connect(youtube);
  await expect(
    youtube.syncDaily({ startDate: "2026-01-01", endDate: "2026-01-02" }),
  ).rejects.toThrow("additional read-only permission");
  expect(youtube.state().connected).toBe(true);
});

it("saves and deduplicates API daily reports, includes them in backups and preserves reports on failure", async () => {
  const { SCOPES } = await import("../../src/main/youtube/oauth");
  let fail = false;
  const { store, vault, youtube } = setup(async (url) => {
    if (url.includes("/token"))
      return Response.json({
        access_token: "fresh",
        expires_in: 3600,
        token_type: "Bearer",
        scope: SCOPES.join(" "),
      });
    if (url.includes("youtubeanalytics")) {
      if (fail) return Response.json({ error: "denied" }, { status: 403 });
      return Response.json({
        columnHeaders: [
          "day",
          "views",
          "estimatedMinutesWatched",
          "subscribersGained",
          "subscribersLost",
        ].map((name, i) => ({
          name,
          columnType: i ? "METRIC" : "DIMENSION",
          dataType: i ? "INTEGER" : "STRING",
        })),
        rows: [["2026-01-01", 100, 120, 5, 2]],
      });
    }
    return Response.json({ items: [channel] });
  });
  await connect(youtube);
  const result = await youtube.syncDaily({
    startDate: "2026-01-01",
    endDate: "2026-01-02",
  });
  const { Reports } = await import("../../src/main/imports/reports");
  const report = new Reports(store).dashboard({ reportId: result.reportId });
  expect(report.selected).toMatchObject({
    source: "youtube-daily",
    channelId: channel.id,
    periodStart: "2026-01-01",
    periodEnd: "2026-01-01",
  });
  expect(report.totals).toMatchObject({
    views: 100,
    watchHours: 2,
    subscribers: 3,
  });
  expect(
    (
      await youtube.syncDaily({
        startDate: "2026-01-01",
        endDate: "2026-01-02",
      })
    ).duplicate,
  ).toBe(true);
  const { checkDatabase } = await import("../../src/main/storage/schema");
  expect(() => checkDatabase(store.db)).not.toThrow();
  fail = true;
  await expect(
    youtube.syncDaily({ startDate: "2026-01-01", endDate: "2026-01-02" }),
  ).rejects.toThrow("HTTP 403");
  expect(new Reports(store).dashboard({}).reports).toHaveLength(1);
  expect(vault.has(`youtube-${store.state().selectedWorkspaceId}`)).toBe(true);
});

it("uses a publisher Desktop client without requiring per-user JSON import", async () => {
  const { store, vault } = setup(async () => Response.json({}));
  vault.delete("youtube-client");
  const publisher = {
    client_id: "publisher.apps.googleusercontent.com",
    client_secret: "fixture-public-desktop",
  };
  let selected: unknown;
  const youtube = new YouTube(
    store,
    vault,
    async () => {},
    fetch,
    async (client) => {
      selected = client;
      return {
        access_token: "fixture",
        refresh_token: "fixture",
        expiresAt: Date.now() + 3600000,
        scopes: [],
      };
    },
    publisher,
  );
  expect(youtube.state()).toMatchObject({
    configured: true,
    clientSource: "app",
  });
  await connect(youtube);
  expect(selected).toEqual(publisher);
  expect(JSON.stringify(youtube.state())).not.toMatch(
    /client_secret|access_token|refresh_token/,
  );
  youtube.disconnect();
  youtube.configure({ installed: client });
  expect(youtube.state().clientSource).toBe("custom");
  youtube.useAppClient();
  expect(youtube.state().clientSource).toBe("app");
});

it("checks protected token storage before starting browser consent with an app client", () => {
  const { store, vault } = setup(async () => Response.json({}));
  vault.delete("youtube-client");
  const blocked = new CredentialVault(store.root, {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => "",
  });
  let started = false;
  const youtube = new YouTube(
    store,
    blocked,
    async () => {
      started = true;
    },
    fetch,
    undefined,
    client,
  );
  expect(() => youtube.connect()).toThrow("protected storage");
  expect(started).toBe(false);
  expect(youtube.state().pending).toBe(false);
});

it("publishes all-history sync atomically and preserves it on failure, cancellation and channel switching", async () => {
  const { SCOPES } = await import("../../src/main/youtube/oauth");
  let fail = false,
    hold = false;
  let release: (() => void) | undefined;
  const { store, vault, youtube } = setup(async (raw) => {
    const url = new URL(raw);
    if (url.pathname.endsWith("/channels"))
      return Response.json({
        items:
          url.searchParams.get("part") === "contentDetails"
            ? [
                {
                  id: channel.id,
                  contentDetails: {
                    relatedPlaylists: { uploads: "UUfixture" },
                  },
                },
              ]
            : [
                {
                  ...channel,
                  snippet: {
                    ...channel.snippet,
                    publishedAt: "2025-01-01T00:00:00Z",
                  },
                },
              ],
      });
    if (url.hostname === "youtubeanalytics.googleapis.com") {
      if (hold) {
        hold = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      if (fail) return Response.json({}, { status: 503 });
      const start = url.searchParams.get("startDate")!;
      return Response.json({
        columnHeaders: [
          "day",
          "views",
          "estimatedMinutesWatched",
          "subscribersGained",
          "subscribersLost",
        ].map((name, i) => ({
          name,
          columnType: i ? "METRIC" : "DIMENSION",
          dataType: i ? "INTEGER" : "STRING",
        })),
        rows: [[start, 20, 120, 3, 1]],
      });
    }
    if (url.pathname.endsWith("/playlistItems"))
      return Response.json({ items: [] });
    throw new Error("Unexpected URL");
  });
  const id = store.state().selectedWorkspaceId!;
  vault.set(
    `youtube-${id}`,
    JSON.stringify({
      client,
      tokens: {
        access_token: "fixture",
        refresh_token: "fixture",
        expiresAt: Date.now() + 3600000,
        scopes: SCOPES,
      },
    }),
  );
  const original = await youtube.syncHistory();
  expect(original.daily?.rows.length).toBeGreaterThan(1);
  expect(youtube.history()).toEqual(original);
  expect(youtube.state().sync).toBe(null);
  fail = true;
  await expect(youtube.syncHistory()).rejects.toThrow();
  expect(youtube.history()).toEqual(original);
  fail = false;
  hold = true;
  const cancelled = youtube.syncHistory();
  while (!release) await new Promise((r) => setTimeout(r, 0));
  expect(youtube.state().sync?.message).toContain("Reading daily");
  await expect(youtube.syncHistory()).rejects.toThrow("already syncing");
  youtube.cancelSync();
  (release as unknown as () => void)();
  await expect(cancelled).rejects.toThrow("Sync stopped");
  expect(youtube.history()).toEqual(original);
  hold = true;
  release = undefined;
  const switched = youtube.syncHistory();
  while (!release) await new Promise((r) => setTimeout(r, 0));
  store.create({ name: "Other channel" });
  (release as unknown as () => void)();
  await expect(switched).rejects.toThrow("Sync stopped");
  expect(youtube.history()).toBe(null);
  store.select({ id });
  expect(youtube.history()).toEqual(original);
});

it("prepares reach with protected channel authorization and shares concurrent setup", async () => {
  const { SCOPES } = await import("../../src/main/youtube/oauth");
  const { REACH_REPORT_TYPE } =
    await import("../../src/main/youtube/reporting");
  let creates = 0;
  const { store, vault, youtube } = setup(async (raw, init) => {
    expect(init.headers).toMatchObject({
      Authorization: "Bearer protected-access",
    });
    const url = new URL(raw);
    if (url.pathname.endsWith("/channels"))
      return Response.json({ items: [channel] });
    if (url.pathname.endsWith("/reportTypes"))
      return Response.json({
        reportTypes: [{ id: REACH_REPORT_TYPE, name: "Basic reach" }],
      });
    if (init.method === "POST") {
      creates++;
      return Response.json({
        id: "job",
        reportTypeId: REACH_REPORT_TYPE,
        name: "Reach",
        createTime: "2026-01-01T00:00:00Z",
      });
    }
    return Response.json({});
  });
  vault.set(
    `youtube-${store.state().selectedWorkspaceId}`,
    JSON.stringify({
      client,
      tokens: {
        access_token: "protected-access",
        refresh_token: "fixture",
        expiresAt: Date.now() + 3600000,
        scopes: SCOPES,
      },
    }),
  );
  const first = youtube.prepareReachJob(),
    second = youtube.prepareReachJob();
  expect(first).toBe(second);
  const result = await first;
  expect(result.state).toBe("job-ready");
  expect(creates).toBe(1);
  expect(JSON.stringify(result)).not.toContain("protected-access");
  store.create({ name: "Other channel" });
  await expect(youtube.prepareReachJob()).rejects.toThrow(
    "Connect to YouTube first",
  );
});

it("stops reach setup on restore/shutdown cancellation, disconnect, channel switch or replaced account", async () => {
  const { SCOPES } = await import("../../src/main/youtube/oauth");
  const { REACH_REPORT_TYPE } =
    await import("../../src/main/youtube/reporting");
  for (const action of ["cancel", "disconnect", "switch", "replace"] as const) {
    let requests = 0;
    const { store, vault, youtube } = setup(async (raw) => {
      if (raw.includes("/channels")) return Response.json({ items: [channel] });
      requests++;
      if (action === "cancel") youtube.cancelAll();
      if (action === "disconnect") youtube.disconnect();
      if (action === "switch") store.create({ name: "Other channel" });
      if (action === "replace")
        vault.set(
          `youtube-${id}`,
          JSON.stringify({
            client,
            tokens: { ...account, access_token: "different-account" },
          }),
        );
      return Response.json({
        reportTypes: [{ id: REACH_REPORT_TYPE, name: "Reach" }],
      });
    });
    const id = store.state().selectedWorkspaceId!;
    const account = {
      access_token: "protected-access",
      refresh_token: "fixture",
      expiresAt: Date.now() + 3600000,
      scopes: SCOPES,
    };
    vault.set(`youtube-${id}`, JSON.stringify({ client, tokens: account }));
    await expect(youtube.prepareReachJob()).rejects.toThrow(
      /Reporting setup stopped|Reach refresh stopped/,
    );
    expect(requests).toBe(1);
  }
// Windows CI can take over Vitest's 5-second default to run the four
// independent cancellation scenarios under concurrent desktop test load.
}, 15000);

it("sets up reach, waits honestly, downloads reports and reopens cached results offline", async () => {
  const { SCOPES } = await import("../../src/main/youtube/oauth");
  const { REACH_REPORT_TYPE } =
    await import("../../src/main/youtube/reporting");
  let available = false,
    offline = false;
  const { store, vault, youtube } = setup(async (raw, init) => {
    if (offline) throw new Error("offline");
    const url = new URL(raw);
    if (url.pathname.endsWith("/channels"))
      return Response.json({ items: [channel] });
    if (url.pathname.endsWith("/reportTypes"))
      return Response.json({
        reportTypes: [{ id: REACH_REPORT_TYPE, name: "Reach" }],
      });
    const job = {
      id: "reach-job",
      reportTypeId: REACH_REPORT_TYPE,
      name: "Reach",
      createTime: "2026-11-01T00:00:00Z",
    };
    if (url.pathname.endsWith("/jobs"))
      return Response.json(init.method === "POST" ? job : { jobs: [job] });
    if (url.pathname.endsWith("/reports"))
      return Response.json({
        reports: available
          ? [
              {
                id: "report",
                jobId: job.id,
                startTime: "2026-11-01T07:00:00Z",
                endTime: "2026-11-02T08:00:00Z",
                createTime: "2026-11-03T00:00:00Z",
                downloadUrl:
                  "https://youtubereporting.googleapis.com/v1/media/reach",
              },
            ]
          : [],
      });
    return new Response(
      `date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n20261101,${channel.id},abcdefghijk,100,10\n20261101,${channel.id},lmnopqrstuv,900,2`,
    );
  });
  const id = store.state().selectedWorkspaceId!;
  vault.set(
    `youtube-${id}`,
    JSON.stringify({
      client,
      tokens: {
        access_token: "fixture",
        refresh_token: "fixture",
        expiresAt: Date.now() + 3600000,
        scopes: SCOPES,
      },
    }),
  );
  expect(youtube.reach({}).enabled).toBe(false);
  expect(await youtube.syncReach()).toMatchObject({
    enabled: true,
    busy: false,
    coveredDays: [],
    impressions: null,
  });
  available = true;
  expect(await youtube.syncReach()).toMatchObject({
    enabled: true,
    busy: false,
    coveredDays: ["2026-11-01"],
    impressions: 1000,
    ctr: 2.8,
  });
  const { checkDatabase } = await import("../../src/main/storage/schema");
  checkDatabase(store.db);
  const { Backups } = await import("../../src/main/storage/backups");
  const backups = new Backups(store),
    backupPath = join(store.root, "reach-enabled.creatorbackup");
  await backups.export(backupPath);
  const preview = backups.inspect(backupPath);
  await backups.restore(preview.previewId);
  expect(youtube.reach({})).toMatchObject({
    enabled: true,
    impressions: 1000,
    ctr: 2.8,
  });
  offline = true;
  await expect(youtube.syncReach()).rejects.toThrow();
  expect(youtube.reach({})).toMatchObject({ impressions: 1000, ctr: 2.8 });
  store.close();
  store.open();
  expect(youtube.reach({ videoId: "abcdefghijk" }).ctr).toBe(10);
  youtube.disconnect();
  expect(youtube.reach({}).impressions).toBe(1000);
});

it("refreshes comments with a separately consented channel grant after a read-only 403", async () => {
  const requests: string[] = [];
  const { youtube, vault, store } = setup(async (url, init) => {
    if (url.includes("/token")) return Response.json({
      access_token: "fresh", expires_in: 3600, token_type: "Bearer",
    });
    if (url.includes("/commentThreads")) {
      const header = (init.headers as { Authorization: string }).Authorization;
      requests.push(header);
      if (header === "Bearer fresh")
        return Response.json({ error: { errors: [{ reason: "forbidden" }] } }, { status: 403 });
      if (header === "Bearer edit-token") return Response.json({ items: [] });
    }
    return Response.json({ items: [channel] });
  });
  await connect(youtube);
  await youtube.sync();
  const workspace = store.state().selectedWorkspaceId!;
  vault.set(`youtube-edit-${workspace}`, JSON.stringify({
    client,
    channelId: channel.id,
    tokens: {
      access_token: "edit-token", refresh_token: "edit-refresh",
      expiresAt: Date.now() + 3600000,
      scopes: ["https://www.googleapis.com/auth/youtube.force-ssl"],
    },
  }));
  const result = await youtube.refreshComments();
  expect(result.items).toEqual([]);
  expect(requests).toEqual(["Bearer fresh", "Bearer edit-token"]);
});
it("does not request elevated permissions when comments get a quota 403", async () => {
  const { youtube, vault, store } = setup(async (url) => {
    if (url.includes("/token")) return Response.json({
      access_token: "fresh", expires_in: 3600, token_type: "Bearer",
    });
    if (url.includes("/commentThreads"))
      return Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 });
    return Response.json({ items: [channel] });
  });
  await connect(youtube);
  await youtube.sync();
  const workspace = store.state().selectedWorkspaceId!;
  vault.set(`youtube-edit-${workspace}`, JSON.stringify({
    client,
    channelId: channel.id,
    tokens: {
      access_token: "edit-token", refresh_token: "edit-refresh",
      expiresAt: Date.now() + 3600000,
      scopes: ["https://www.googleapis.com/auth/youtube.force-ssl"],
    },
  }));
  await expect(youtube.refreshComments()).rejects.toThrow("quota or rate limit");
});

function commentThread(n: number, replies = 0) {
  const at = new Date(Date.UTC(2026, 10, 20) - n * 60_000).toISOString();
  return { id: `t${n}`, snippet: {
    channelId: channel.id, videoId: "abcdefghijk", totalReplyCount: replies,
    topLevelComment: { id: `c${n}`, snippet: {
      authorDisplayName: "Viewer", authorChannelId: { value: `UC${"v".repeat(22)}` },
      textOriginal: `Question ${n}`, publishedAt: at, updatedAt: at,
    } },
  } };
}
/** Serves 160 threads in pages of 50, then two pages of replies for thread 1. */
function commentsSetup(replies: (page: string | null) => Response) {
  const calls: URL[] = [];
  const context = setup(async (raw) => {
    const url = new URL(raw);
    if (url.pathname.endsWith("/token"))
      return Response.json({ access_token: "fresh", expires_in: 3600, token_type: "Bearer" });
    if (url.pathname.endsWith("/commentThreads")) {
      calls.push(url);
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const items = Array.from({ length: Math.min(50, 160 - start) }, (_, i) => commentThread(start + i, start + i === 1 ? 7 : 0));
      return Response.json({ items, ...(start + 50 < 160 ? { nextPageToken: String(start + 50) } : {}) });
    }
    if (url.pathname.endsWith("/comments")) {
      calls.push(url);
      return replies(url.searchParams.get("pageToken"));
    }
    return Response.json({ items: [channel] });
  });
  return { ...context, calls };
}
const reply = (id: string, owner: boolean) => ({ id, snippet: {
  authorDisplayName: owner ? "Me" : "Viewer", authorChannelId: { value: owner ? channel.id : `UC${"v".repeat(22)}` },
  textOriginal: "Reply", publishedAt: "2026-11-21T00:00:00Z", updatedAt: "2026-11-21T00:00:00Z",
} });
it("loads deeper comment history on request and keeps it after a short refresh", async () => {
  const { youtube, calls } = commentsSetup(() => Response.json({ items: [] }));
  await connect(youtube);
  await youtube.sync();
  expect(await youtube.refreshComments()).toMatchObject({ complete: false, items: { length: 100 } });
  expect(calls).toHaveLength(2);
  expect(await youtube.refreshComments({ threads: 300 })).toMatchObject({ complete: true, items: { length: 160 } });
  expect(calls).toHaveLength(6);
  youtube.markComments({ ids: ["t150"], unread: false });
  const short = await youtube.refreshComments({ threads: 100 });
  expect(short.items).toHaveLength(160);
  expect(short.items.find((item) => item.id === "t150")?.unread).toBe(false);
  await expect(youtube.refreshComments({ threads: 5000 } as never)).rejects.toThrow();
});
it("reads every reply to settle an unknown response without writing to YouTube", async () => {
  const { youtube, calls } = commentsSetup((page) => page
    ? Response.json({ items: [reply("r2", true)] })
    : Response.json({ items: [reply("r1", false)], nextPageToken: "more" }));
  await connect(youtube);
  await youtube.sync();
  const before = await youtube.refreshComments();
  expect(before.items.find((item) => item.id === "t1")?.response).toBe("unknown");
  const result = await youtube.commentReplies({ id: "t1" });
  expect(calls.at(-1)!.searchParams.get("parentId")).toBe("c1");
  expect(result).toMatchObject({ complete: true, replies: [{ id: "r1", fromChannel: false }, { id: "r2", fromChannel: true }] });
  expect(youtube.commentsInbox()!.items.find((item) => item.id === "t1")).toMatchObject({ response: "responded", unread: true });
  expect((await youtube.refreshComments()).items.find((item) => item.id === "t1")?.response).toBe("responded");
  await expect(youtube.commentReplies({ id: "missing" })).rejects.toThrow("isn't in this channel's inbox");
});
it("explains a deleted conversation and preserves the inbox", async () => {
  const { youtube } = commentsSetup(() =>
    Response.json({ error: { errors: [{ reason: "commentNotFound" }] } }, { status: 404 }));
  await connect(youtube);
  await youtube.sync();
  const before = await youtube.refreshComments();
  await expect(youtube.commentReplies({ id: "t1" })).rejects.toThrow("no longer has this conversation");
  expect(youtube.commentsInbox()).toEqual(before);
});
it("marks comments in bulk, undoes it, and changes nothing if one is unknown", async () => {
  const { youtube } = commentsSetup(() => Response.json({ items: [] }));
  await connect(youtube);
  await youtube.sync();
  await youtube.refreshComments();
  const unread = () => youtube.commentsInbox()!.items.filter((item) => item.unread).length;
  youtube.markComments({ ids: ["t1", "t2"], unread: false });
  expect(unread()).toBe(98);
  expect(() => youtube.markComments({ ids: ["t3", "missing"], unread: false })).toThrow();
  expect(unread()).toBe(98);
  youtube.markComments({ ids: ["t1", "t2"], unread: true });
  expect(unread()).toBe(100);
  expect(youtube.commentURL({ id: "t1" })).toBe("https://www.youtube.com/watch?v=abcdefghijk&lc=c1");
});
