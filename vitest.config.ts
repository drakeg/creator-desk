import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // Real SQLite files with full disk syncs are slow on some hosted Windows runners.
    testTimeout: 30_000,
  },
});
