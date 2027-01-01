import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { errorResult } from "../../shared/contracts";
import type { AgentKey } from "../../shared/agents";
import type { AgentAccess } from "./access";
import { toolsFor } from "./tools";

const MAX_BODY = 256 * 1024;
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
/** host.docker.internal lets an agent in a container on this computer reach the app. */
const HOSTS = ["127.0.0.1", "localhost", "host.docker.internal"];
const rpc = z.object({
  jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number()]).optional(),
  method: z.string().max(100), params: z.record(z.string(), z.unknown()).optional(),
});
type Run = (name: string, input: unknown, key: AgentKey) => Promise<unknown>;

class Refused extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Refused(413, "The request is too large.");
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Refused(400, "Send a JSON body."); }
}
const describe = (key: AgentKey) => toolsFor(key.scope).map(tool => ({
  name: tool.name, description: tool.description,
  inputSchema: z.toJSONSchema(tool.input, { io: "input" }),
  annotations: { readOnlyHint: tool.scope === "read", destructiveHint: false },
}));

/** A loopback-only server. MCP at /mcp, and the same tools as plain JSON at /v1/tools. */
export class AgentServer {
  private server: Server | null = null;
  error: string | null = null;
  constructor(private access: AgentAccess, private run: Run, private version: string, private port: number) {}
  get running() { return !!this.server?.listening; }
  get address() {
    const bound = this.server?.address() as AddressInfo | null | undefined;
    return `http://127.0.0.1:${bound?.port ?? this.port}`;
  }
  async start(): Promise<void> {
    if (this.server) return;
    this.error = null;
    const server = createServer((request, response) => void this.handle(request, response));
    server.requestTimeout = 30_000;
    server.maxConnections = 32;
    this.server = server;
    await new Promise<void>(resolve => {
      server.once("error", (error: NodeJS.ErrnoException) => {
        this.server = null;
        this.error = error.code === "EADDRINUSE"
          ? `Port ${this.port} is in use by another program. Close it, then turn access off and on.`
          : "Agent access could not start.";
        resolve();
      });
      server.listen(this.port, "127.0.0.1", resolve);
    });
  }
  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.error = null;
    if (!server) return;
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
  private authorize(request: IncomingMessage): AgentKey {
    // Browsers always send Origin on these requests. No web page may use this, even with a key.
    if (request.headers.origin !== undefined) throw new Refused(403, "Web pages cannot use agent access.");
    const host = (request.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    if (!HOSTS.includes(host)) throw new Refused(403, "Use the address shown in Creator Desk.");
    const given = /^Bearer (cdk_[A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? "")?.[1];
    const key = given && this.access.enabled ? this.access.find(given) : null;
    if (!key) throw new Refused(401, "This key is missing, wrong or removed. The creator makes keys in Creator Desk, under Settings.");
    return key;
  }
  private async call(name: string, input: unknown, key: AgentKey) {
    // The request body may have taken a while. A key removed meanwhile must not work.
    if (!this.access.keys().some(item => item.id === key.id)) throw new Refused(401, "This key was removed.");
    let detail = "";
    let result;
    try {
      result = { ok: true as const, value: await this.run(name, input, key) };
      const video = z.object({ videoId: z.string().max(11) }).safeParse(input);
      detail = video.success ? video.data.videoId : "";
    } catch (error) {
      result = errorResult(error);
      if (!result.ok) detail = result.error.message;
    }
    this.access.log(key, toolsFor("suggest").some(tool => tool.name === name) ? name : "Unknown tool", result.ok, detail);
    return result;
  }
  private async mcp(message: unknown, key: AgentKey): Promise<unknown> {
    const parsed = rpc.safeParse(message);
    if (!parsed.success) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
    const { id, method, params } = parsed.data;
    if (id === undefined) return null;
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    if (method === "initialize") {
      const asked = String(params?.protocolVersion ?? "");
      return answer({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "creator-desk", version: this.version },
        instructions: "Saved YouTube channel data, and a place to leave drafts and ideas for the creator. Nothing here publishes.",
      });
    }
    if (method === "ping") return answer({});
    if (method === "tools/list") return answer({ tools: describe(key) });
    if (method === "tools/call") {
      const result = await this.call(String(params?.name ?? ""), params?.arguments, key);
      return answer({
        content: [{ type: "text", text: result.ok ? JSON.stringify(result.value) : result.error.message }],
        isError: !result.ok,
      });
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    const send = (status: number, value?: unknown) => {
      if (response.headersSent || response.destroyed) return;
      response.writeHead(status, {
        "Cache-Control": "no-store",
        ...(value === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
        ...(status === 413 ? { Connection: "close" } : {}),
      });
      response.end(value === undefined ? undefined : JSON.stringify(value));
    };
    try {
      const key = this.authorize(request);
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const named = /^\/v1\/tools\/([a-z_]{1,60})$/.exec(path)?.[1];
      if (path === "/mcp") {
        if (request.method !== "POST") throw new Refused(405, "Use POST.");
        const answer = await this.mcp(await body(request), key);
        return answer === null ? send(202) : send(200, answer);
      }
      if (path === "/v1/tools" && request.method === "GET") return send(200, { tools: describe(key) });
      if (named && request.method === "POST") {
        const result = await this.call(named, await body(request), key);
        return send(result.ok ? 200 : result.error.code === "NOT_FOUND" ? 404 : 400, result);
      }
      throw new Refused(404, "Use /mcp, GET /v1/tools or POST /v1/tools/{name}.");
    } catch (error) {
      send(error instanceof Refused ? error.status : 500, { ok: false, error: {
        message: error instanceof Refused ? error.message : "Creator Desk could not answer.",
      } });
    }
  }
}
