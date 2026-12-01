import { defineConfig } from "@playwright/test";
process.env.E2E_BUSINESS_SIDEBAR = "1";
export default defineConfig({
  testDir: "../apps/web/tests",
  testMatch: "business-sidebar.spec.ts",
  workers: 1,
  timeout: 120000,
  expect: { timeout: 15000 },
  outputDir: "../.runtime/business-sidebar-playwright",
  reporter: [
    ["list"],
    ["json", { outputFile: "../.runtime/business-sidebar-results.json" }],
  ],
  use: {
    baseURL: "http://localhost:4320",
    ...(process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {}),
    actionTimeout: 15000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
