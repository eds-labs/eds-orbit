import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["apps/analytics-collector/src/**/*.test.ts"],
    fileParallelism: false,
  },
});
