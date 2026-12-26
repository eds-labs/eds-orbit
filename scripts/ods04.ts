import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { loadWorktreeTestEnv } from "./test-database.ts";
import { screenshotBrowserArgs } from "./ods04-projects.ts";

const browserImage =
  "mcr.microsoft.com/playwright@sha256:bc6ab0d6d44ff4826e4cb8c1e6d801e185bfc42bb0753f8e2a30efc70db054c7";
const references = resolve("apps/web/tests/ods/snapshots");
const runtime = resolve(".runtime/ods04");
const mode = process.argv[2];
const modes = ["quick", "visual", "a11y", "webkit", "review", "release"];
const review = mode === "review";
const visual = mode === "visual";
const checkpoint = review || visual ? process.argv[3] : undefined;
const studioOff = (review || visual) && process.argv[4] === "--studio-off";
if (
  !modes.includes(mode) ||
  (!(review || visual) && process.argv.length !== 3) ||
  (review && !checkpoint) ||
  (checkpoint &&
    (checkpoint.length > 1024 ||
      !/^[a-z0-9][a-z0-9-]+(?:,[a-z0-9][a-z0-9-]+)*$/.test(checkpoint))) ||
  ((review || visual) &&
    process.argv.length !== (studioOff ? 5 : checkpoint ? 4 : 3)) ||
  (checkpoint === "initial" && (!review || studioOff))
) {
  throw new Error(
    "Use quick, visual [checkpoint] [--studio-off], a11y, webkit, release, or review <checkpoint> [--studio-off].",
  );
}
if (
  process.env.ODS04_NEGATIVE_VISUAL === "1" &&
  !(visual && checkpoint === "shell-expanded-light-en")
) {
  throw new Error(
    "The visual negative control is available only for the named read-only shell comparison.",
  );
}

const initial = checkpoint === "initial";
if (initial && existsSync(references))
  throw new Error("Initial review requires a checkout without snapshots.");

const localConfig = resolve(
  process.env.ORBIT_CONFIG_FILE ?? ".runtime/local.env",
);
if (
  !existsSync(localConfig) ||
  !loadWorktreeTestEnv()?.startsWith("orbit_test_")
) {
  throw new Error(
    "Configure the local test environment and run node scripts/test-db-for-worktree.ts first.",
  );
}
if (!existsSync("apps/web/.next/BUILD_ID")) {
  throw new Error("Build apps/web before running the ODS browser checks.");
}

const require = createRequire(import.meta.url);
const testRequire = createRequire(
  require.resolve("@playwright/test/package.json"),
);
const playwrightPackage = testRequire.resolve("playwright/package.json");
const playwright = dirname(playwrightPackage);
const core = dirname(
  createRequire(playwrightPackage).resolve("playwright-core/package.json"),
);
mkdirSync(runtime, { recursive: true });
const redis = new URL(
  parseEnv(readFileSync(localConfig, "utf8")).REDIS_URL ??
    "redis://127.0.0.1:56379",
);
if (
  !["127.0.0.1", "localhost"].includes(redis.hostname) ||
  redis.protocol !== "redis:"
) {
  throw new Error("The ODS fixture requires a local Redis instance.");
}
const fixtureDirectory = mkdtempSync(resolve(runtime, "fixture-"));
const config = resolve(fixtureDirectory, "fixture.env");
writeFileSync(
  config,
  [
    `REDIS_URL=${JSON.stringify(redis.href)}`,
    "EXECUTION_MODE=test",
    "ENABLE_EXTERNAL_WRITES=false",
    `AUTH_SECRET=${randomBytes(32).toString("hex")}`,
    `CREDENTIAL_KEY=${randomBytes(32).toString("hex")}`,
    `ORBIT_SETUP_TOKEN=${randomBytes(32).toString("hex")}`,
  ].join("\n") + "\n",
  { mode: 0o600 },
);

function docker(args: string[]) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 60_000,
  }).trim();
}

let container: string | undefined;
let fixture: ChildProcess | undefined;
let interrupted = false;
function stopBrowser() {
  if (container) {
    docker(["stop", "-t", "5", container]);
    container = undefined;
  }
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    interrupted = true;
    fixture?.kill(signal);
    if (!fixture) {
      stopBrowser();
      process.exitCode = 130;
    }
  });
}

async function startBrowser() {
  container = docker([
    "run",
    "--detach",
    "--rm",
    "--init",
    "--platform",
    "linux/amd64",
    "--shm-size",
    "1g",
    "--env",
    "FONTCONFIG_FILE=/runner/fonts.conf",
    "--mount",
    `type=bind,source=${resolve("scripts/ods04-fonts.conf")},target=/runner/fonts.conf,readonly`,

    "--publish",
    "127.0.0.1::3000",
    "--mount",
    `type=bind,source=${playwright},target=/runner/node_modules/playwright,readonly`,
    "--mount",
    `type=bind,source=${core},target=/runner/node_modules/playwright-core,readonly`,
    browserImage,
    "node",
    "/runner/node_modules/playwright/cli.js",
    "run-server",
    "--host",
    "0.0.0.0",
    "--port",
    "3000",
  ]);
  const address = docker(["port", container, "3000/tcp"]);
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const output = docker(["logs", container]);
    const endpoint = /Listening on ws:\/\/[^/\s]+(\/[^\s]*)?/.exec(output);
    if (endpoint) {
      const fonts = docker([
        "exec",
        container,
        "sh",
        "-ec",
        'for face in "system-ui:style=Regular" "system-ui:style=Bold" "monospace:style=Regular"; do path=$(fc-match --format="%{file}" "$face"); sha256sum "$path"; done',
      ]);
      const fingerprint = {
        image: browserImage,
        platform: "linux/amd64",
        playwright: (require(playwrightPackage) as { version: string }).version,
        node: process.version,
        browserServerNode: docker(["exec", container, "node", "--version"]),
        fonts: fonts.split("\n"),
        screenshotBrowserArgs,
      };
      const recorded = JSON.stringify(fingerprint, null, 2) + "\n";
      writeFileSync(resolve(runtime, "browser-environment.json"), recorded);
      if (mode === "visual" || mode === "release") {
        const expected = readFileSync(
          "apps/web/tests/ods/reference-environment.json",
          "utf8",
        );
        if (recorded !== expected) {
          throw new Error(
            "The browser or font fingerprint differs from the checked-in reference environment.",
          );
        }
      }
      return `ws://${address}${endpoint[1] ?? ""}`;
    }
    await delay(500);
  }
  throw new Error("The pinned Playwright browser server did not start.");
}

function runFixture(
  endpoint: string,
  off: boolean,
  reviewDirectory?: string,
  capture = false,
) {
  if (interrupted) return Promise.resolve(130);
  const started = Date.now();
  return new Promise<number>((done, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/business-sidebar-acceptance.ts"],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          ORBIT_CONFIG_FILE: config,
          ODS04_MODE: mode,
          ODS04_STUDIO: off ? "off" : "on",
          ODS04_BROWSER_WS: endpoint,
          ODS04_REVIEW_DIR: reviewDirectory,
          ODS04_CHECKPOINT: initial ? undefined : checkpoint,
          ODS04_REVIEW_CAPTURE: capture ? "1" : undefined,
          E2E_ODS02_PARITY: undefined,
          E2E_STUDIO: off ? "off" : "profiles",
          E2E_STUDIO_PRODUCTION: "1",
          ORBIT_HOME_WIDGETS: "true",
          ORBIT_STUDIO_DASHBOARDS: off ? "false" : "true",
        },
      },
    );
    fixture = child;
    child.once("error", reject);
    child.once("exit", (status) => {
      fixture = undefined;
      console.log(
        `ODS 04 ${mode}, Studio ${off ? "off" : "on"}: ${((Date.now() - started) / 1000).toFixed(1)} s`,
      );
      done(status ?? 1);
    });
  });
}

async function main() {
  const endpoint = await startBrowser();
  if (review) {
    const label = checkpoint?.includes(",") ? "selected" : checkpoint;
    const candidate = mkdtempSync(resolve(runtime, `review-${label}-`));
    if (existsSync(references)) {
      cpSync(references, candidate, { recursive: true });
      const comparison = await runFixture(endpoint, studioOff, candidate);
      console.log(
        `Existing reference comparison exited ${comparison}; see the review diff artifacts.`,
      );
    }
    const first = await runFixture(endpoint, studioOff, candidate, true);
    const second = initial
      ? await runFixture(endpoint, true, candidate, true)
      : 0;
    if (first || second)
      throw new Error("The screenshot candidate could not be captured.");
    console.log(`Candidate images: ${candidate}`);
    return;
  }
  const first = await runFixture(endpoint, studioOff);
  const second =
    (mode === "visual" && !checkpoint) || mode === "release"
      ? await runFixture(endpoint, true)
      : 0;
  if (first || second) throw new Error("ODS 04 checks failed.");
}

try {
  await main();
} finally {
  try {
    stopBrowser();
  } finally {
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
}
