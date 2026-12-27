import { defineConfig, devices } from "@playwright/test";
import { screenshotBrowserArgs } from "./scripts/ods04-projects";

const endpoint = process.env.ODS04_BROWSER_WS;
const evidence = process.env.ODS04_STUDIO === "off" ? "off" : "on";
const reviewDirectory = process.env.ODS04_REVIEW_DIR;
const runName = reviewDirectory
  ? process.env.ODS04_REVIEW_CAPTURE === "1"
    ? "candidate"
    : "review-diff"
  : "results";

export default defineConfig({
  testDir: "apps/web/tests/ods",
  snapshotPathTemplate: reviewDirectory
    ? `${reviewDirectory}/{testFileName}/{arg}{ext}`
    : "{testDir}/snapshots/{testFileName}/{arg}{ext}",
  outputDir: `.runtime/ods04/${runName}-${evidence}`,
  reporter: [["list"]],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  updateSnapshots: "none",
  timeout: 90_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      scale: "css",
      threshold: 0,
      maxDiffPixels: 0,
    },
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4340",
    timezoneId: "UTC",
    locale: "en-US",
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    trace: "off",
    screenshot: "only-on-failure",
    video: "off",
    ...(endpoint
      ? {
          connectOptions: {
            wsEndpoint: endpoint,
            exposeNetwork: "<loopback>",
            timeout: 45_000,
          },
        }
      : {}),
  },
  projects: [
    {
      name: "visual",
      testMatch: ["**/visual.spec.ts", "**/catalog-visual.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { args: screenshotBrowserArgs },
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "chromium",
      testMatch: [
        "**/layout.spec.ts",
        "**/a11y.spec.ts",
        "**/catalog-a11y.spec.ts",
        "**/erp-hardening.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "webkit",
      testMatch: [
        "**/webkit.spec.ts",
        "**/catalog-webkit.spec.ts",
        "**/erp-hardening.spec.ts",
      ],
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});
