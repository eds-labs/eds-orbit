import { defineConfig } from "vitest/config";
import { existsSync } from "node:fs";
if (existsSync(".runtime/test.env")) process.loadEnvFile(".runtime/test.env");
export default defineConfig({
  test: {
    include: ["packages/analytics-store/src/*.test.ts"],
    fileParallelism: false,
  },
});
