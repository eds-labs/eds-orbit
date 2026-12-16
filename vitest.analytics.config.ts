import { defineConfig } from "vitest/config";
import { existsSync } from "node:fs";

// Standalone ingestion must remain testable without initializing Orbit Core.
// This file contains local isolated TEST_* credentials only; never prints them.
if (existsSync(".runtime/test.env")) process.loadEnvFile(".runtime/test.env");
export default defineConfig({
  test: {
    include: [
      "apps/analytics-collector/**/*.test.ts",
      "packages/analytics-store/**/*.test.ts",
      "packages/analytics-sdk/**/*.test.ts",
      "scripts/boundaries.test.mjs",
    ],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
