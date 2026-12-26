/** Reproducible local browser acceptance; owns and stops only its child processes. */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, openSync, closeSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { loadWorktreeTestEnv, testUrlKeys } from "./test-database.ts";
const root = process.cwd();
const odsMode = process.env.ODS04_MODE;
const odsPilot = process.env.E2E_ODS06 === "1";
const odsOff = process.env.ODS04_STUDIO === "off";
const odsLabel = odsOff ? "ods04-off" : "ods04";
const isolatedParity = process.env.ODS02_PARITY_ISOLATED === "1";
const webPort = odsMode ? (odsOff ? 4342 : 4340) : isolatedParity ? 4350 : odsPilot ? 4352 : 4320;
const apiPort = webPort + 1;
const webOrigin = `http://localhost:${webPort}`;
const apiOrigin = `http://127.0.0.1:${apiPort}`;

const parityMode = process.env.E2E_ODS02_PARITY;
const parityBrowser = process.env.PLAYWRIGHT_BROWSER === "webkit" ? "webkit" : "chromium";
if (parityMode !== undefined && parityMode !== "record" && parityMode !== "compare")
  throw new Error("E2E_ODS02_PARITY must be record or compare.");
if (parityMode && process.env.E2E_STUDIO_PRODUCTION !== "1")
  throw new Error("ODS 02 parity requires a production build of each web app.");
if (parityMode && process.env.E2E_STUDIO && process.env.E2E_STUDIO !== "profiles")
  throw new Error("ODS 02 parity uses the Studio profiles fixture.");
const webApp = resolve(
  parityMode ? process.env.ODS02_WEB_APP_DIR ?? "apps/web" : "apps/web",
);
if (parityMode && !existsSync(resolve(webApp, ".next/BUILD_ID")))
  throw new Error(`Build the ODS 02 comparison web app first: ${webApp}`);
const config = resolve(process.env.ORBIT_CONFIG_FILE ?? ".runtime/local.env");
if (!existsSync(config) || !existsSync(".runtime/test.env"))
  throw new Error(
    "Set ORBIT_CONFIG_FILE to a local runtime file and prepare this worktree's test database first.",
  );
mkdirSync(".runtime", { recursive: true });
for (const port of [webPort, apiPort]) {
  const probe = createServer();
  await new Promise<void>((done, reject) => {
    probe.once("error", () =>
      reject(
        new Error(
          `Port ${port} is already occupied; stop the existing local fixture first.`,
        ),
      ),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(() => done()));
  });
}
const children: ChildProcess[] = [];
const quickActionSpacing = process.env.E2E_QUICK_ACTION_SPACING === "1";
const pricingAcceptance = process.env.E2E_PR07_8 === "1";
const pickAcceptance = process.env.E2E_AP04_04 === "1";
const transferAcceptance = process.env.E2E_AP04_05 === "1";
const planningAcceptance = process.env.E2E_AP04_03 === "1";
const countAcceptance = process.env.E2E_AP04_07 === "1";
const articleLogisticsAcceptance = process.env.E2E_AP04_08A === "1";
const packagingAcceptance = process.env.E2E_AP04_08B === "1";
const warehouseWorkspaceAcceptance = process.env.E2E_AP04_11 === "1";
const shipmentOperationsAcceptance = process.env.E2E_AP04_10 === "1";
const tariffAcceptance = process.env.E2E_AP04_09 === "1";
const shippingMasterAcceptance = process.env.E2E_AP04_08C === "1";
const warehouseAcceptance =
  warehouseWorkspaceAcceptance ||
  shipmentOperationsAcceptance ||
  tariffAcceptance ||
  shippingMasterAcceptance ||
  packagingAcceptance ||
  articleLogisticsAcceptance ||
  process.env.E2E_AP04_STUDIO === "1" ||
  pickAcceptance ||
  transferAcceptance ||
  planningAcceptance ||
  countAcceptance;
const defaultStudioMode = pricingAcceptance
  ? "full"
  : warehouseWorkspaceAcceptance
    ? "profiles"
    : warehouseAcceptance
      ? "tables"
      : undefined;
const studioMode =
  parityMode
    ? "profiles"
    : process.env.E2E_STUDIO ?? (quickActionSpacing ? "partners" : defaultStudioMode);
const pricingStudio = pricingAcceptance && studioMode === "full";
const partnerStudio = studioMode === "partners";
const fullNativePartners =
  partnerStudio && process.env.E2E_STUDIO_PARTNER_NATIVE === "full";
const nativePartners =
  fullNativePartners ||
  (partnerStudio && process.env.E2E_STUDIO_PARTNER_NATIVE === "1");
const studio07Enabled = partnerStudio && !nativePartners;
const partnerLegacy =
  studio07Enabled && process.env.E2E_STUDIO_PARTNER_LEGACY !== "0";
const partnerMatrix =
  studio07Enabled && process.env.E2E_STUDIO_PARTNER_MATRIX === "1";
const partnerPerformance =
  studio07Enabled && process.env.E2E_STUDIO_PARTNER_PERF === "1";
const partnerReferenceIds = ["crm", "customers", "suppliers"] as const;
const partnerReferences = new Set(
  studio07Enabled
    ? (
        process.env.E2E_STUDIO_PARTNER_REFERENCES ??
        partnerReferenceIds.join(",")
      )
        .split(",")
        .filter(Boolean)
    : [],
);
for (const id of partnerReferences)
  if (!partnerReferenceIds.some((reference) => reference === id))
    throw new Error(`Unknown Studio partner reference: ${id}`);
const studio07Fixture = resolve(
  ".runtime/ap02",
  nativePartners
    ? "studio07-native"
    : partnerPerformance
      ? "studio07-perf"
      : "studio07",
);
const profiles =
  pricingStudio ||
  studioMode === "profiles" ||
  (studio07Enabled && process.env.E2E_STUDIO_PARTNER_PROFILES !== "0");
const quick =
  articleLogisticsAcceptance ||
  pricingStudio ||
  studioMode === "profiles" ||
  partnerLegacy ||
  studioMode === "quick" ||
  studioMode === "quick-only";
const tables =
  pricingStudio ||
  studioMode === "profiles" ||
  partnerLegacy ||
  studioMode === "tables" ||
  studioMode === "quick";
const fullStudio = studioMode === "full" || tables;
const advancedStudio = studioMode === "advanced" || fullStudio;
const env = {
  ...process.env,
  ORBIT_API_ORIGIN: apiOrigin,
  PLAYWRIGHT_BASE_URL: webOrigin,
  E2E_SEED: partnerStudio
    ? resolve(studio07Fixture, "browser-user.json")
    : resolve(odsMode ? `.runtime/${odsLabel}-e2e-user.json` : isolatedParity ? ".runtime/ods02-parity-e2e-user.json" : ".runtime/business-sidebar-e2e-user.json"),
  ...(nativePartners ? { E2E_AP02: "1" } : {}),
  ...(fullNativePartners
    ? {
        E2E_SUPPLIER_IMPORT: "1",
        E2E_SUPPLIER_STOCK: "1",
        E2E_SUPPLIER_FEEDS: "1",
      }
    : {}),
  ...(pricingAcceptance ? { E2E_ERP_FAVORITES: "1", E2E_STUDIO: studioMode } : {}),
  ...(warehouseAcceptance ? { E2E_STUDIO: studioMode } : {}),
  ...(warehouseWorkspaceAcceptance || parityMode
    ? { ORBIT_STUDIO_DASHBOARDS: "true" }
    : {}),
  ...(parityMode
    ? {
        E2E_STUDIO: "profiles",
        ORBIT_HOME_WIDGETS: "true",
        ODS02_BASELINE_FILE: resolve(
          process.env.ODS02_BASELINE_FILE ?? `.runtime/ods02-baseline-${parityBrowser}.json`,
        ),
      }
    : {}),
  ...(pickAcceptance ? { ORBIT_STUDIO_SALES_WORKSPACES: "true" } : {}),
  E2E_SUPPORT: "1",
  E2E_SOCIAL: "1",
  E2E_CMS: "1",
  E2E_AGENTS: "1",
  ...(studioMode
    ? {
        E2E_INVENTORY: "1",
        ORBIT_STUDIO_ARTICLE:
          studioMode === "off" ||
          studioMode === "quick-only" ||
          (partnerStudio && !partnerLegacy)
            ? "false"
            : "true",
        ORBIT_STUDIO_PROFILES: profiles ? "true" : "false",
        ORBIT_STUDIO_QUICK_EDIT: quick ? "true" : "false",
        ORBIT_STUDIO_ARTICLE_FULL: fullStudio ? "true" : "false",
        ORBIT_STUDIO_TABLES: tables ? "true" : "false",
        ORBIT_STUDIO_ADVANCED: advancedStudio ? "true" : "false",
        ORBIT_STUDIO_PARTNER: advancedStudio ? "true" : "false",
        ORBIT_STUDIO_PARTNER_FULL: String(partnerReferences.has("crm")),
        ORBIT_STUDIO_CUSTOMERS: String(partnerReferences.has("customers")),
        ORBIT_STUDIO_SUPPLIERS: String(partnerReferences.has("suppliers")),
      }
    : {}),
};
function start(
  args: string[],
  cwd: string,
  log?: string,
  childEnv: NodeJS.ProcessEnv = env,
) {
  const fd = log ? openSync(log, "w", 0o600) : undefined;
  const child = spawn(process.execPath, args, {
    cwd,
    env: childEnv,
    stdio: fd === undefined ? "inherit" : ["ignore", fd, fd],
  });
  if (fd !== undefined) closeSync(fd);
  children.push(child);
  return child;
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  for (
    let attempt = 0;
    attempt < 150 && child.exitCode === null && child.signalCode === null;
    attempt++
  )
    await delay(100);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    console.error(
      "A local child required forced shutdown; inspect fixture cleanup before reuse.",
    );
  }
}
let stopping: Promise<void> | undefined;
function cleanup() {
  return (stopping ??= (async () => {
    for (const child of [...children].reverse()) await stop(child);
  })());
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    void cleanup().then(() => process.exit(130));
  });
async function ready(child: ChildProcess, url: string) {
  for (let attempt = 0; attempt < 180; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error(
        `Local fixture exited before ${url} was ready; see .runtime/sidebar-*.log`,
      );
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* Start-up is still in progress. */
    }
    await delay(500);
  }
  throw new Error(`Local fixture readiness timed out: ${url}`);
}
const require = createRequire(import.meta.url);
const cli = require.resolve("@playwright/test/cli");
async function exitCode(child: ChildProcess) {
  return new Promise<number>((done) => {
    child.once("exit", (code) => done(code ?? 1));
    child.once("error", () => done(1));
  });
}
async function run(args: string[]) {
  const child = start([cli, "test", ...args], root);
  const code = await exitCode(child);
  if (code !== 0) throw new Error(`Browser acceptance exited ${code}.`);
}

async function startPartnerFixture() {
  const database = loadWorktreeTestEnv();
  if (!database?.startsWith("orbit_test_"))
    throw new Error(
      "The partner fixture requires an isolated worktree database.",
    );
  mkdirSync(studio07Fixture, { recursive: true });
  const fixtureEnv: NodeJS.ProcessEnv = {
    ...env,
    AP02_BROWSER_SEED_FILE: env.E2E_SEED,
    EXECUTION_MODE: "test",
    ENABLE_EXTERNAL_WRITES: "false",
    QUEUE_NAMESPACE: process.env.QUEUE_NAMESPACE,
    PUBLISHER_INSTANCE_ID: process.env.PUBLISHER_INSTANCE_ID,
  };
  for (const key of testUrlKeys) {
    fixtureEnv[key] = process.env[key];
    fixtureEnv[key.slice(5)] = process.env[key];
  }
  const command = [
    `--env-file=${config}`,
    "--import",
    "tsx",
    "scripts/ap02-browser-fixture.ts",
  ];
  const seed = start(
    [...command, "seed"],
    root,
    ".runtime/studio07-seed.log",
    fixtureEnv,
  );
  if (await exitCode(seed))
    throw new Error(
      "Seeding the local partner fixture failed. See .runtime/studio07-seed.log.",
    );
  return start(
    [...command, "serve"],
    root,
    ".runtime/sidebar-api.log",
    fixtureEnv,
  );
}

try {
  const api = partnerStudio
    ? await startPartnerFixture()
    : start(
        [
          `--env-file=${config}`,
          "--import",
          "tsx",
          "scripts/business-sidebar-browser.ts",
        ],
        root,
        odsMode ? `.runtime/${odsLabel}-api.log` : isolatedParity ? ".runtime/ods02-parity-api.log" : odsPilot ? ".runtime/ods06-api.log" : ".runtime/sidebar-api.log",
      );
  await ready(api, `${apiOrigin}/api/setup`);
  const web = start(
    [
      resolve(webApp, "node_modules/next/dist/bin/next"),
      process.env.E2E_STUDIO_PRODUCTION === "1" ? "start" : "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(webPort),
    ],
    webApp,
    odsMode ? `.runtime/${odsLabel}-web.log` : isolatedParity ? ".runtime/ods02-parity-web.log" : odsPilot ? ".runtime/ods06-web.log" : ".runtime/sidebar-web.log",
  );
  await ready(web, webOrigin);
  const spec = (name: string) => `apps/web/tests/${name}.spec.ts`;
  if (odsMode) {
    const { runOdsProjects } = await import("./ods04-projects.ts");
    await runOdsProjects(odsMode, studioMode === "off", run);
  } else if (parityMode) {
    await run([
      spec("ods02-computed-parity"),
      spec("appearance"),
      spec("responsive-polish"),
      "--grep",
      "computed design and layout|chooses Light, Dark or System|dashboard's content width|span the standalone page|mobile drawer keeps focus",
      `--output=.runtime/ods02-parity-${parityBrowser}-${parityMode}`,
    ]);
  } else if (quickActionSpacing) {
    await run([spec("erp-quick-action-spacing")]);
  } else if (pricingAcceptance) {
    await run([spec("pr07-8-pricing-acceptance"), "--output=.runtime/pr07-8-playwright"]);
  } else if (process.env.E2E_AP04_12 === "1") {
    await run([spec("erp-stock-block-approval")]);
  } else if (warehouseWorkspaceAcceptance) {
    await run([spec("erp-warehouse-acceptance"), spec("orbit-studio-profiles-admin")]);
  } else if (shipmentOperationsAcceptance) {
    await run([spec("logistics-shipment-operations")]);
  } else if (tariffAcceptance) {
    await run([spec("logistics-tariffs")]);
  } else if (shippingMasterAcceptance) {
    await run([spec("logistics-shipping-master")]);
  } else if (packagingAcceptance) {
    await run([spec("logistics-packaging")]);
  } else if (articleLogisticsAcceptance) {
    await run([spec("inventory-article-logistics")]);
  } else if (countAcceptance) {
    await run([spec("inventory-stock-counts")]);
  } else if (planningAcceptance) {
    await run([spec("inventory-stock-planning")]);
  } else if (transferAcceptance) {
    await run([spec("inventory-stock-transfers")]);
  } else if (pickAcceptance) {
    await run([spec("inventory-pick-list")]);
  } else if (warehouseAcceptance) {
    await run([
      spec("inventory-warehouses"),
      spec("inventory-stock-operations"),
      spec("inventory-stock-tracking"),
    ]);
  } else if (partnerStudio) {
    await run(
      nativePartners
        ? [
            "ap02-native-customer-offer",
            "ap02-dual-partner-profiles",
            "ap02-business-partner-navigation",
            "ap02-sales-customers",
            "ap02-partner-overview",
            "ap02-supplier-profile",
            ...(fullNativePartners
              ? [
                  "ap02-crm-partner-fields",
                  "ap02-crm-partners",
                  "ap02-partner-contract-history",
                  "ap02-partner-finance-history",
                  "ap02-partner-notes",
                  "ap02-partner-purchasing-history",
                  "ap02-partner-tax-identifiers",
                  "ap02-sales-customer-conditions",
                  "ap02-source-dropshipping",
                  "ap02-supplier-price-lists",
                  "supplier-import-preview",
                  "supplier-feeds",
                  "supplier-stock",
                ]
              : []),
          ].map(spec)
        : [
            spec("orbit-studio-partner-masters"),
            ...(partnerPerformance
              ? ["--grep", "measures repeated"]
              : partnerMatrix
                ? ["--grep", "AP07 flags independently"]
                : []),
          ],
    );
  } else if (studioMode) {
    const cases = profiles
      ? [
          spec("orbit-studio-profiles"),
          spec("orbit-studio-profiles-admin"),
          spec("orbit-studio-profile-personal"),
        ]
      : quick
        ? [spec("orbit-studio-quick"), spec("orbit-studio-quick-transitions")]
        : tables
          ? [
              spec("orbit-studio-table-designer"),
              spec("orbit-studio-table-references"),
            ]
          : studioMode === "full"
            ? [spec("orbit-studio-full")]
            : studioMode === "advanced"
              ? [spec("orbit-studio-advanced"), spec("orbit-studio-crm")]
              : [spec("orbit-studio")];
    if (studioMode === "off") {
      cases.push(
        spec("inventory-article-master"),
        spec("orbit-studio-quick"),
        spec("orbit-studio-profiles"),
        spec("orbit-studio-profiles-admin"),
        spec("orbit-studio-crm"),
        spec("orbit-studio-full"),
        spec("orbit-studio-table-designer"),
      );
    }
    if (odsPilot && studioMode === "off") {
      cases.push(
        ...[
          "inventory-article-detail",
          "inventory-articles",
          "inventory-attributes",
          "inventory-categories",
          "inventory-localized-content",
          "inventory-media",
        ].map(spec),
      );
    }
    const pilotGrep = odsPilot ? process.env.E2E_ODS06_GREP : undefined;
    await run(pilotGrep ? [...cases, "--grep", pilotGrep] : cases);
  } else {
    await run(["-c", "scripts/business-sidebar-browser.config.ts"]);
    await run([
      "apps/web/tests/navigation.spec.ts",
      "apps/web/tests/settings-center-on.spec.ts",
      "--grep",
      "pickers|legacy paths|home prompt|business areas|mobile bar|support group|the user menu|a local module",
    ]);
    if (process.env.E2E_ERP_FAVORITES === "1") {
      await run([spec("erp-favorites"), spec("pr07-6-erp-navigation")]);
    }
  }
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Sidebar browser acceptance failed.",
  );
  process.exitCode = 1;
} finally {
  await cleanup();
}
