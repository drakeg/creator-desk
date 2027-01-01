import type { AiConfig, AiPurpose } from "./shorts";

export type AiKind = AiConfig["kind"];
type Task = "chat" | "speech";
export interface AiPreset {
  id: string; name: string; kind: AiKind; baseURL: string;
  /** local runs on this computer. online sends the described data to that company. */
  where: "local" | "online";
  tasks: Task[];
  /** Where the creator makes a key, shown as plain text. */
  keys?: string;
  modelHint?: string;
}
const local = (id: string, name: string, port: number, tasks: Task[] = ["chat"]): AiPreset =>
  ({ id, name, kind: "compatible", baseURL: `http://localhost:${port}/v1`, where: "local", tasks });
const online = (id: string, name: string, baseURL: string, keys: string, tasks: Task[] = ["chat"], modelHint?: string): AiPreset =>
  ({ id, name, kind: "compatible", baseURL, where: "online", tasks, keys, modelHint });

/** Addresses only. Every one is still saved, allowed and keyed by the creator. */
export const AI_PRESETS: readonly AiPreset[] = [
  { id: "ollama", name: "Ollama", kind: "ollama", baseURL: "http://localhost:11434", where: "local", tasks: ["chat"] },
  local("lmstudio", "LM Studio", 1234),
  local("jan", "Jan", 1337),
  local("gpt4all", "GPT4All", 4891),
  local("port-8080", "llama.cpp, LocalAI or MLX (port 8080)", 8080, ["chat", "speech"]),
  local("port-8000", "vLLM or Speaches (port 8000)", 8000, ["chat", "speech"]),
  { id: "anthropic", name: "Claude (Anthropic)", kind: "anthropic", baseURL: "https://api.anthropic.com/v1", where: "online", tasks: ["chat"], keys: "platform.claude.com" },
  online("openai", "OpenAI", "https://api.openai.com/v1", "platform.openai.com", ["chat", "speech"], "whisper-1"),
  online("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "aistudio.google.com"),
  online("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "openrouter.ai"),
  online("groq", "Groq", "https://api.groq.com/openai/v1", "console.groq.com", ["chat", "speech"], "whisper-large-v3-turbo"),
  online("mistral", "Mistral", "https://api.mistral.ai/v1", "console.mistral.ai"),
  online("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "platform.deepseek.com"),
  online("xai", "xAI (Grok)", "https://api.x.ai/v1", "console.x.ai"),
  online("together", "Together AI", "https://api.together.xyz/v1", "api.together.ai"),
];
export const taskOf = (purpose: AiPurpose): Task => purpose === "speech" ? "speech" : "chat";
const plain = (url: string) => url.trim().replace(/\/+$/, "").replace("//127.0.0.1:", "//localhost:");
export const presetFor = (kind: AiKind, baseURL: string) =>
  AI_PRESETS.find(item => item.kind === kind && item.baseURL === plain(baseURL)) ?? null;

export interface LocalAi {
  presetId: string;
  /** ready: answered with models. locked: wants an API key. closed: installed, but its server is off. */
  state: "ready" | "locked" | "closed";
  models: { name: string; online: boolean }[];
}
const SPEECH = /whisper|parakeet|transcri|canary|(?:^|[-_/])(?:asr|stt)(?:$|[-_])/i;
const NOT_CHAT = /embed|rerank|(?:^|[-_/:])(?:bge|tts|clip)(?:$|[-_])/i;
/** Leaves out models whose name shows they cannot do the job. Anything unclear stays in. */
export const fitsTask = (model: string, task: Task) =>
  task === "speech" ? SPEECH.test(model) : !SPEECH.test(model) && !NOT_CHAT.test(model);
