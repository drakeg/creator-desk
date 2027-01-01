import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { AI_PRESETS, type LocalAi } from "../../shared/ai-providers";

const TIMEOUT = 2000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_MODELS = 200;
const name = z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/);
/** Ollama can also list models that run on its own servers. Those are not on this computer. */
const ollama = z.object({ models: z.array(z.object({ name, remote_host: z.string().optional() })).max(1000) });
const compatible = z.object({ data: z.array(z.object({ id: name })).max(1000) });

/** Usual install locations. Only whether they exist is checked. */
function places(id: string): string[] {
  const home = homedir();
  const mac = (app: string) => [`/Applications/${app}.app`, join(home, "Applications", `${app}.app`)];
  const windows = (...parts: string[]) => process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, ...parts)] : [];
  switch (id) {
    case "ollama": return process.platform === "darwin" ? [...mac("Ollama"), "/opt/homebrew/bin/ollama", "/usr/local/bin/ollama"]
      : process.platform === "win32" ? windows("Programs", "Ollama") : ["/usr/local/bin/ollama", "/usr/bin/ollama"];
    case "lmstudio": return process.platform === "darwin" ? mac("LM Studio")
      : process.platform === "win32" ? windows("Programs", "LM Studio") : [join(home, ".lmstudio")];
    case "jan": return process.platform === "darwin" ? mac("Jan") : process.platform === "win32" ? windows("Programs", "jan") : [];
    case "gpt4all": return process.platform === "darwin" ? [...mac("GPT4All"), "/Applications/gpt4all"] : [];
    default: return [];
  }
}
async function json(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      size += value.length;
      if (size > MAX_BYTES) return null;
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}
/** Asks the usual ports on this computer which models they offer. Sends no key and no channel data. */
export async function findLocalAi(
  request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
  installed: (id: string) => boolean = id => places(id).some(path => existsSync(path)),
): Promise<LocalAi[]> {
  const found = await Promise.all(AI_PRESETS.filter(item => item.where === "local").map(async (preset): Promise<LocalAi | null> => {
    try {
      const response = await request(`${preset.baseURL}${preset.kind === "ollama" ? "/api/tags" : "/models"}`,
        { redirect: "error", signal: AbortSignal.timeout(TIMEOUT) });
      if ([401, 403].includes(response.status)) {
        await response.body?.cancel();
        // On a shared port this could be any program, so only a known app is named.
        return installed(preset.id) ? { presetId: preset.id, state: "locked", models: [] } : null;
      }
      const body = response.ok ? await json(response) : null;
      const models = preset.kind === "ollama"
        ? ollama.parse(body).models.map(item => ({ name: item.name, online: !!item.remote_host || /[:-]cloud$/.test(item.name) }))
        : compatible.parse(body).data.map(item => ({ name: item.id, online: false }));
      return { presetId: preset.id, state: "ready", models: models.slice(0, MAX_MODELS) };
    } catch {
      return installed(preset.id) ? { presetId: preset.id, state: "closed", models: [] } : null;
    }
  }));
  return found.filter(item => item !== null);
}
