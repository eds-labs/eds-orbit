import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const timezone = "Europe/Berlin";
const main = "refs/remotes/origin/main";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function cleanCheckout() {
  if (git("status", "--porcelain", "--untracked-files=all")) {
    throw new Error(
      "The design measurement requires a clean, committed checkout.",
    );
  }
}

function run() {
  const { values } = parseArgs({ options: { delivery: { type: "boolean" } } });
  const isCI = process.env.GITHUB_ACTIONS === "true";
  process.chdir(git("rev-parse", "--show-toplevel"));
  const commit = git("rev-parse", "HEAD");
  cleanCheckout();
  if (isCI && commit !== process.env.GITHUB_SHA) {
    throw new Error(
      "The design checkout does not match the GitHub event commit.",
    );
  }
  const integratedMain = git("rev-parse", "--verify", main);
  if (isCI && values.delivery)
    throw new Error("Delivery preflight is a local check.");
  const verifyRemote = !isCI && (values.delivery || commit === integratedMain);
  const remoteMain = verifyRemote
    ? git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(
        "\t",
      )[0]
    : null;
  if (values.delivery) {
    if (remoteMain !== integratedMain) {
      throw new Error(
        "Fetch and integrate the latest origin/main before delivery.",
      );
    }
    execFileSync("git", [
      "merge-base",
      "--is-ancestor",
      integratedMain,
      commit,
    ]);
  }

  const capturedAt = new Date();
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(
    capturedAt,
  );
  const weekday = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    weekday: "long",
  }).format(capturedAt);
  const mainSnapshot =
    commit === integratedMain &&
    (isCI
      ? process.env.GITHUB_REF === "refs/heads/main"
      : commit === remoteMain);
  const scope = values.delivery
    ? "delivery"
    : mainSnapshot
      ? "main"
      : "diagnostic";
  const dayDirectory = `.runtime/design-calibration/${date}`;
  mkdirSync(dayDirectory, { recursive: true });
  const path = mkdtempSync(`${dayDirectory}/${scope}-${commit}-`);

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/design-check.ts", "--format", "json"],
    {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  if (result.error) throw result.error;
  cleanCheckout();
  if (
    git("rev-parse", "HEAD") !== commit ||
    git("rev-parse", "--verify", main) !== integratedMain
  ) {
    throw new Error(
      "The checkout or origin/main changed during the design measurement.",
    );
  }
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.stdout) {
    const report = JSON.parse(result.stdout);
    writeFileSync(`${path}/report.json`, result.stdout);
    console.log(
      `Orbit design check (${report.mode}) — ${report.totals.total} findings, ${report.totals.new} new, ${report.resolved} resolved.`,
    );
    for (const issue of report.issues) console.log(issue);
    for (const finding of report.findings.filter(
      ({ status }) => status === "new",
    )) {
      console.log(
        `${finding.path}:${finding.line}:${finding.column} ${finding.rule} (${finding.value}). ${finding.suggestion}`,
      );
    }
  }
  const metadata = {
    version: 1,
    capturedAt: capturedAt.toISOString(),
    date,
    timezone,
    weekday,
    scope,
    commit,
    integratedMain,
    event: isCI ? process.env.GITHUB_EVENT_NAME : "local",
    node: process.version,
    pnpm:
      process.env.npm_config_user_agent?.match(/\bpnpm\/([^ ]+)/)?.[1] ?? null,
    checkerTree: git("rev-parse", "HEAD:scripts/design-check"),
    checkerEntry: git("rev-parse", "HEAD:scripts/design-check.ts"),
    groupingConfig: git("rev-parse", "HEAD:scripts/boundaries.json"),
    tokenSource: git(
      "rev-parse",
      "HEAD:apps/web/src/platform/design-tokens/tokens.source.ts",
    ),
    lockfile: git("rev-parse", "HEAD:pnpm-lock.yaml"),
    checkerExitCode: result.status ?? 2,
  };
  writeFileSync(
    `${path}/measurement.json`,
    JSON.stringify(metadata, null, 2) + "\n",
  );
  console.log(
    `Measurement saved to ${path}. Working-day acceptance requires review.`,
  );
  process.exitCode = metadata.checkerExitCode;
}

try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
