import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentAccess } from "../../src/main/agents/access";
import { AgentServer } from "../../src/main/agents/server";
import { AGENT_TOOLS, runAgentTool, type AgentContext } from "../../src/main/agents/tools";
import { Ideas } from "../../src/main/storage/ideas";
import { DraftVersions } from "../../src/main/storage/draft-versions";
import { Store } from "../../src/main/storage/store";
import { AGENT_YOUTUBE_READS_PER_DAY, type AgentScope } from "../../src/shared/agents";

const CHANNEL = "UC1234567890123456789012";
const VIDEO = "abcdefghijk";
const open: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const close of open.splice(0).reverse()) await close(); });

async function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "agents-")));
  open.push(() => { store.close(); rmSync(store.root, { recursive: true, force: true }); });
  const workspace = store.create({ name: "RV channel" });
  const clock = { now: new Date("2027-01-01T12:00:00.000Z") };
  const access = new AgentAccess(store.root, () => clock.now);
  const video = { videoId: VIDEO, channelId: CHANNEL, title: "Old title", description: "See https://example.com/gear",
    tags: ["rv"], fetchedAt: "2027-01-01T00:00:00.000Z" };
  const context = {
    store, keywords: () => ({ list: () => ({ keywords: [], searchesRemainingToday: 1 }) }), useYouTube: () => access.useYouTube(),
    competitors: () => ({ list: () => ({ channels: [], rates: {}, events: [], checksRemainingToday: 1 }) }),
    youtube: {
      state: () => ({ connected: true, snapshot: { id: CHANNEL, title: "RV channel" } }),
      latestAudit: () => ({ fetchedAt: "2027-01-01T00:00:00.000Z", query: { channelId: CHANNEL, startDate: "2026-12-01", endDate: "2026-12-28" },
        data: { total: null, sources: [["YT_SEARCH", 5, 1]], terms: [["hitch height", 9, 1]], videos: [[VIDEO, 400, 10, 3, 1]], partial: false,
          previous: { startDate: "2026-11-03", endDate: "2026-11-30", total: null, sources: [] } } }),
      history: () => null, evidence: () => ({ reach: null, curves: 0, videos: [] }),
      commentsInbox: () => ({ channelId: CHANNEL, fetchedAt: "2027-01-01T00:00:00.000Z", complete: true, items: [{
        id: "t1", commentId: "c1", videoId: VIDEO, author: "Private Person", text: "Which hitch is that?",
        publishedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", response: "unanswered", replyCount: 0, unread: true,
      }] }),
      optimizeVideo: async () => video,
    },
  } as unknown as AgentContext;
  const server = new AgentServer(access, (name, input, key) => runAgentTool(name, input, key, context), "1.2.3", 0);
  await server.start();
  open.push(() => server.stop());
  access.setEnabled(true);
  const make = (name: string, scope: AgentScope) => access.create({ name, scope }, workspace);
  const call = async (path: string, key: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${server.address}${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${key}`, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  return { store, access, clock, server, make, call, workspace };
}

it("reads the saved audit and keywords without contacting YouTube", async () => {
  const { make, call } = await setup();
  const key = make("Priya", "read");
  const read = async (name: string) => JSON.stringify((await call(`/v1/tools/${name}`, key, {})).body);
  expect(await read("channel_audit")).toContain("YouTube search");
  expect(await read("keyword_ideas")).toContain("hitch height");
  expect(await read("keyword_ranks")).not.toContain("error");
});

describe("agent keys", () => {
  it("stores only a hash, outside the database, and survives a restart", async () => {
    const { store, access, make } = await setup();
    const key = make("Priya", "read");
    const file = readFileSync(join(store.root, "agent-access.json"), "utf8");
    expect(file).not.toContain(key);
    expect(JSON.stringify(access.keys())).not.toMatch(/hash|cdk_/);
    expect(new AgentAccess(store.root).find(key)).toMatchObject({ name: "Priya", scope: "read" });
    expect(access.find(`${key.slice(0, -1)}${key.endsWith("A") ? "B" : "A"}`)).toBeNull();
    expect(() => make("priya", "read")).toThrow(/has that name/);
  });
  it("stays off when its file is damaged", async () => {
    const { store } = await setup();
    writeFileSync(join(store.root, "agent-access.json"), "{");
    expect(new AgentAccess(store.root)).toMatchObject({ enabled: false });
  });
  it("records who was given access, what they did and when it was removed", async () => {
    const { access, make, call } = await setup();
    const key = make("Priya", "read");
    await call("/v1/tools/list_ideas", key, {});
    await call("/v1/tools/propose_idea", key, { title: "Not allowed" });
    access.remove(access.keys()[0]!.id);
    expect(access.activity().map(item => [item.agent, item.action, item.ok])).toEqual([
      ["You", "Removed a key", true], ["Priya", "propose_idea", false], ["Priya", "list_ideas", true],
      ["You", "Created a key", true], ["You", "Turned access on", true],
    ]);
    expect((await call("/v1/tools", key)).status).toBe(401);
  });
});
describe("agent server", () => {
  it("refuses missing keys, web pages, other host names and disabled access", async () => {
    const { server, access, make, call } = await setup();
    const key = make("Priya", "read");
    expect((await call("/v1/tools", "cdk_wrong")).status).toBe(401);
    expect((await call("/v1/tools", key, undefined, { Origin: "https://evil.example" })).status).toBe(403);
    const rebound = await new Promise<number>((resolve, reject) => request(`${server.address}/v1/tools`,
      { headers: { Host: "evil.example", Authorization: `Bearer ${key}` } }, r => { r.resume(); resolve(r.statusCode!); })
      .on("error", reject).end());
    expect(rebound).toBe(403);
    expect((await call("/v1/tools", key)).status).toBe(200);
    expect((await call("/v1/tools/list_ideas", key, { a: "x".repeat(300_000) })).status).toBe(413);
    access.setEnabled(false);
    expect((await call("/v1/tools", key)).status).toBe(401);
  });
  it("speaks MCP and lists only what the key may use", async () => {
    const { make, call } = await setup();
    const key = make("Reader", "read");
    const rpc = (method: string, params?: unknown, id: number | undefined = 1) =>
      call("/mcp", key, { jsonrpc: "2.0", ...(id ? { id } : {}), method, ...(params ? { params } : {}) });
    expect((await rpc("initialize", { protocolVersion: "2025-06-18" })).body.result)
      .toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "creator-desk", version: "1.2.3" } });
    expect(await rpc("notifications/initialized", undefined, 0)).toEqual({ status: 202, body: null });
    const { tools } = (await rpc("tools/list")).body.result;
    expect(tools.map((item: { name: string }) => item.name)).not.toContain("propose_video_draft");
    expect(tools[1].inputSchema).toMatchObject({ type: "object", properties: { limit: { type: "integer" } } });
    const result = (await rpc("tools/call", { name: "list_comments", arguments: {} })).body.result;
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("Which hitch is that?");
    expect(result.content[0].text).not.toContain("Private Person");
    expect((await rpc("tools/call", { name: "propose_idea", arguments: { title: "An idea" } })).body.result)
      .toMatchObject({ isError: true });
    expect((await rpc("resources/list")).body.error.code).toBe(-32601);
  });
});
describe("agent tools", () => {
  it("has nothing that publishes, replies, deletes or changes settings", () => {
    expect(AGENT_TOOLS.filter(item => item.scope === "suggest").map(item => item.name))
      .toEqual(["propose_idea", "propose_video_draft"]);
    expect(AGENT_TOOLS.some(item => /publish|post|reply|delete|remove|set_|update/.test(item.name))).toBe(false);
  });
  it("leaves drafts and ideas for the creator, labelled with the agent", async () => {
    const { store, make, call } = await setup();
    const key = make("Sophie", "suggest");
    const draft = await call("/v1/tools/propose_video_draft", key, { videoId: VIDEO, label: "Clearer", description: "A short summary." });
    expect(draft.body.value).toMatchObject({ savedAs: "Sophie: Clearer", wouldRemove: ["https://example.com/gear"] });
    expect(new DraftVersions(store).list({ videoId: VIDEO, channelId: CHANNEL })[0])
      .toMatchObject({ draft: { title: "Old title", description: "A short summary.", tags: "rv" } });
    expect(store.getOptimizationDraft(VIDEO, CHANNEL)).toBeNull();
    expect((await call("/v1/tools/propose_idea", key, { title: "Hitch myths" })).status).toBe(200);
    expect(new Ideas(store).list()[0]).toMatchObject({ title: "Hitch myths", status: "idea", notes: "Suggested by Sophie." });
    expect((await call("/v1/tools/propose_idea", key, { title: "Hitch Myths!" })).status).toBe(400);
    expect((await call("/v1/tools/propose_video_draft", key, { videoId: VIDEO, label: "Empty" })).status).toBe(400);
  });
  it("works only while the key's own channel is open", async () => {
    const { store, make, call } = await setup();
    const key = make("Priya", "read");
    store.create({ name: "Another channel" });
    expect((await call("/v1/tools/list_ideas", key, {})).body.error.message).toMatch(/another channel open/);
  });
  it("shares one daily allowance for YouTube lookups", async () => {
    const { access, clock, make, call } = await setup();
    const key = make("Priya", "read");
    for (let i = 0; i < AGENT_YOUTUBE_READS_PER_DAY; i++) access.useYouTube();
    expect((await call("/v1/tools/get_video", key, { videoId: VIDEO })).body.error.message).toMatch(/reset at midnight UTC/);
    clock.now = new Date("2027-01-02T00:00:00.000Z");
    expect((await call("/v1/tools/get_video", key, { videoId: VIDEO })).status).toBe(200);
  });
});
