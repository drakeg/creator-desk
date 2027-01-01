import { expect, it } from "vitest";
import { findLocalAi } from "../../src/main/shorts/local-ai";
import { jsonText } from "../../src/main/shorts/ai";
import { AI_PRESETS, fitsTask, presetFor } from "../../src/shared/ai-providers";
import { endpoint } from "../../src/shared/shorts";

it("lists models from running local servers, and says when an app is closed or wants a key", async () => {
  const asked: { url: string; init: RequestInit }[] = [];
  const found = await findLocalAi(async (url, init) => {
    asked.push({ url, init });
    if (url === "http://localhost:11434/api/tags")
      return Response.json({ models: [{ name: "llama3.2:3b" }, { name: "big:cloud" }, { name: "other", remote_host: "https://ollama.com" }] });
    if (url.includes(":1337/") || url.includes(":8000/")) return new Response("no", { status: 401 });
    if (url.includes(":8080/")) return new Response("<html>A different program</html>");
    throw new TypeError("refused");
  }, id => ["jan", "lmstudio"].includes(id));
  expect(found).toEqual([
    { presetId: "ollama", state: "ready", models: [
      { name: "llama3.2:3b", online: false }, { name: "big:cloud", online: true }, { name: "other", online: true }] },
    { presetId: "lmstudio", state: "closed", models: [] },
    { presetId: "jan", state: "locked", models: [] },
  ]);
  // Only this computer, and nothing about the creator.
  for (const { url, init } of asked) {
    expect(new URL(url).hostname).toBe("localhost");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeUndefined();
  }
});
it("has unique presets with addresses the app accepts, and recognises a saved one", () => {
  expect(new Set(AI_PRESETS.map(item => item.id)).size).toBe(AI_PRESETS.length);
  for (const item of AI_PRESETS) {
    expect(endpoint.safeParse(item.baseURL).success).toBe(true);
    expect(presetFor(item.kind, `${item.baseURL}/`)).toBe(item);
    expect(item.baseURL.startsWith("https:")).toBe(item.where === "online");
  }
  expect(presetFor("ollama", "http://127.0.0.1:11434")?.id).toBe("ollama");
  expect(presetFor("compatible", "https://example.com/v1")).toBeNull();
});
it("offers only models that suit the job", () => {
  expect(["llama3.2:3b", "nomic-embed-text", "whisper-large-v3", "qwen3:8b"].filter(name => fitsTask(name, "chat"))).toEqual(["llama3.2:3b", "qwen3:8b"]);
  expect(["llama3.2:3b", "Systran/faster-whisper-small"].filter(name => fitsTask(name, "speech"))).toEqual(["Systran/faster-whisper-small"]);
});
it("finds the JSON in a wordy answer", () => {
  expect(jsonText('<think>{"no":1}</think>Here:\n```json\n{"reply":"Hi {there}"}\n```')).toBe('{"reply":"Hi {there}"}');
  expect(jsonText("nothing")).toBe("nothing");
});
