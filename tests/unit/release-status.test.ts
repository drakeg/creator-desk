import { describe, expect, it } from "vitest";
import {
  releaseDecision,
  releaseStatus,
} from "../../scripts/release-status.mjs";

describe("release publication status", () => {
  it("publishes a new version or resumes an existing draft", async () => {
    expect(await releaseStatus(new Response(null, { status: 404 }))).toBe(
      "new",
    );
    expect(await releaseStatus(Response.json({ draft: true }))).toBe("draft");
  });

  it("preserves an already published release", async () => {
    expect(await releaseStatus(Response.json({ draft: false }))).toBe(
      "published",
    );
  });

  it.each([401, 403, 429, 500])("fails closed on HTTP %i", async (status) => {
    await expect(releaseStatus(new Response(null, { status }))).rejects.toThrow(
      `GitHub release lookup failed (HTTP ${status})`,
    );
  });

  it("rejects malformed success responses instead of overwriting a release", async () => {
    await expect(releaseStatus(Response.json({}))).rejects.toThrow(
      "Invalid GitHub release response",
    );
    await expect(
      releaseStatus(Response.json({ draft: "false" })),
    ).rejects.toThrow("Invalid GitHub release response");
    await expect(releaseStatus(new Response("not JSON"))).rejects.toThrow();
  });
});

describe("which commit may publish a version", () => {
  const bump = { version: "0.20.0", parentVersion: "0.19.0" };
  const later = { version: "0.20.0", parentVersion: "0.20.0" };

  it("publishes or resumes from the commit that changed the version", () => {
    expect(releaseDecision({ status: "new", ...bump })).toBe("publish");
    expect(releaseDecision({ status: "draft", ...bump })).toBe("publish");
  });

  it("never publishes a later merge while the release build is unfinished", () => {
    expect(releaseDecision({ status: "new", ...later })).toBe(
      "not-release-commit",
    );
    expect(releaseDecision({ status: "draft", ...later })).toBe(
      "not-release-commit",
    );
  });

  it("leaves a published version alone for every commit", () => {
    for (const commit of [bump, later])
      expect(releaseDecision({ status: "published", ...commit })).toBe(
        "already-published",
      );
  });
});
