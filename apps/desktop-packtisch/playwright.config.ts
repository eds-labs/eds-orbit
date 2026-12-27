import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4324",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "Chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "WebKit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: "pnpm exec vite preview --host 127.0.0.1 --port 4324 --strictPort",
    url: "http://127.0.0.1:4324",
  },
});
