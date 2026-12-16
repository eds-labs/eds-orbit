import { defineConfig } from "vitest/config";
/** Browser SDK unit tests deliberately do not bootstrap Orbit server providers. */
export default defineConfig({
  test: { include: ["packages/analytics-sdk/src/**/*.test.ts"] },
});
