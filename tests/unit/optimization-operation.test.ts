import { describe, expect, it } from "vitest";
import { beginOptimizationOperation } from "../../src/shared/optimization-operation";
import type { DraftOperation } from "../../src/shared/optimization-operation";

describe("optimization operation guard", () => {
  it.each(["save", "remove", "publish"] as const)("rejects overlapping operations during %s", operation => {
    const active = new Map<string, DraftOperation>();
    expect(beginOptimizationOperation(active, "video-a", operation)).toBe(true);
    for (const next of ["save", "remove", "publish"] as const) {
      expect(beginOptimizationOperation(active, "video-a", next)).toBe(false);
    }
    expect(active.get("video-a")).toBe(operation);
  });

  it("allows independent local operations for distinct videos", () => {
    const active = new Map<string, DraftOperation>();
    expect(beginOptimizationOperation(active, "video-a", "save")).toBe(true);
    expect(beginOptimizationOperation(active, "video-b", "remove")).toBe(true);
    expect(active.size).toBe(2);
  });

  it("rejects a second publish or new local operation until a publish finishes", () => {
    const active = new Map<string, DraftOperation>();
    expect(beginOptimizationOperation(active, "video-a", "publish")).toBe(true);
    for (const operation of ["save", "remove", "publish"] as const) {
      expect(beginOptimizationOperation(active, "video-b", operation)).toBe(false);
    }
    active.delete("video-a");
    expect(beginOptimizationOperation(active, "video-b", "publish")).toBe(true);
  });

  it("allows retry after a rejected operation releases its lock", async () => {
    const active = new Map<string, DraftOperation>();
    const fail = async () => {
      if (!beginOptimizationOperation(active, "video-a", "save")) return;
      try { await Promise.reject(new Error("disk unavailable")); }
      finally { active.delete("video-a"); }
    };
    await expect(fail()).rejects.toThrow("disk unavailable");
    expect(beginOptimizationOperation(active, "video-a", "remove")).toBe(true);
  });
});
