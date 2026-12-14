import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "test/android/**/*.test.ts",
      "test/e2e/**/*.test.ts",
      "test/matrix/**/*.test.ts",
      "test/site/**/*.test.js",
    ],
    // Some tests run generated scripts under bash. On Windows that is Git's MSYS bash,
    // which takes seconds to start when the whole suite is running beside it.
    testTimeout: process.platform === "win32" ? 30_000 : 5_000,
  },
});
