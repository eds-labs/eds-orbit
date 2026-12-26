import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { scanCss } from "./design-check/css";
import { comparisonRef, DesignRepository } from "./design-check/repository";
import { designRegistry } from "./design-check/registry";
import {
  baselineFromFindings,
  emptyBaseline,
  emptyExceptions,
  evaluateRatchet,
  parseBaseline,
  parseExceptions,
  parsePolicy,
  pruneBaseline,
  type Baseline,
  type Exceptions,
  type Policy,
} from "./design-check/ratchet";
import { designReport, formatDesignReport } from "./design-check/report";
import { inspectUtility, scanTypeScript } from "./design-check/typescript";
import type { Finding } from "./design-check/types";

const policyPath = "scripts/design-check/policy.json";
const exceptionsPath = "scripts/design-check/exceptions.json";
const baselinePath = "scripts/design-check/baseline.json";

function options() {
  const { values } = parseArgs({
    options: {
      format: { type: "string", default: "text" },
      output: { type: "string" },
      all: { type: "boolean" },
      "preview-block": { type: "boolean" },
      prune: { type: "boolean" },
    },
  });
  const { format, output, all, prune, "preview-block": preview } = values;
  if (format !== "json" && format !== "text")
    throw new Error("--format must be text or json.");
  if (all && format === "json")
    throw new Error("JSON already includes all findings.");
  if (
    output &&
    (!/^\.runtime\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(
      output,
    ) ||
      !output.endsWith(format === "json" ? ".json" : ".txt"))
  )
    throw new Error(
      "--output must be a .runtime path ending in .json or .txt to match --format.",
    );
  if (preview && prune)
    throw new Error("--preview-block and --prune are mutually exclusive.");
  return { format, output, all: all ?? false, prune, preview };
}

function required<T>(
  value: unknown,
  parser: (input: unknown, label: string) => T,
  path: string,
): T {
  if (value === undefined)
    throw new Error(`Required design configuration is missing: ${path}.`);
  return parser(value, path);
}

async function main() {
  const args = options();
  const repo = new DesignRepository();
  const currentPolicy = required(
    repo.json(policyPath),
    parsePolicy,
    policyPath,
  );
  const exceptions = required(
    repo.json(exceptionsPath),
    parseExceptions,
    exceptionsPath,
  );
  const stored = repo.json(baselinePath);
  const candidateBaseline =
    stored !== undefined ? parseBaseline(stored, baselinePath) : emptyBaseline;
  const context = comparisonRef(process.env, (path) =>
    JSON.parse(readFileSync(path, "utf8")),
  );
  const comparisonBase = context.ref ? repo.resolveCommit(context.ref) : null;

  let previous:
    { policy: Policy; baseline: Baseline; exceptions: Exceptions } | undefined;
  if (comparisonBase) {
    const raw = repo.historicJson(comparisonBase, policyPath);
    if (raw !== undefined) {
      const policy = parsePolicy(raw, `${comparisonBase}:${policyPath}`);
      const trustedBaseline = repo.historicJson(comparisonBase, baselinePath);
      const trustedExceptions = repo.historicJson(
        comparisonBase,
        exceptionsPath,
      );
      previous = {
        policy,
        baseline:
          policy.mode === "blocking"
            ? required(
                trustedBaseline,
                parseBaseline,
                `${comparisonBase}:${baselinePath}`,
              )
            : emptyBaseline,
        exceptions: required(
          trustedExceptions,
          parseExceptions,
          `${comparisonBase}:${exceptionsPath}`,
        ),
      };
    }
  }

  if (
    previous &&
    previous.policy.calibrationBase !== currentPolicy.calibrationBase
  ) {
    throw new Error(
      "The calibration Git object ID differs from the trusted policy.",
    );
  }
  if (currentPolicy.mode === "blocking" && stored === undefined) {
    throw new Error(
      "The blocking policy requires a versioned design baseline.",
    );
  }
  if (
    args.preview &&
    (currentPolicy.mode !== "report" || previous?.policy.mode === "blocking")
  ) {
    throw new Error(
      "--preview-block is for the report phase. Run the active gate without the preview flag.",
    );
  }
  if (
    args.prune &&
    (context.diagnostic ||
      currentPolicy.mode !== "blocking" ||
      previous?.policy.mode !== "blocking")
  ) {
    throw new Error(
      "--prune requires an active trusted blocking baseline and an integrated main.",
    );
  }
  if (!context.diagnostic && currentPolicy.mode === "blocking" && !previous) {
    throw new Error(
      "Activate blocking only after the reporting policy is present in the trusted main history.",
    );
  }
  if (
    comparisonBase &&
    (currentPolicy.mode === "blocking" || previous?.policy.mode === "blocking")
  ) {
    repo.requireAncestor(comparisonBase);
  }
  if (
    currentPolicy.mode === "report" &&
    stored !== undefined &&
    previous?.policy.mode !== "blocking"
  ) {
    throw new Error(
      "The versioned baseline belongs to the separately approved blocking activation.",
    );
  }

  const calibrationBase = repo.resolveCommit(currentPolicy.calibrationBase);
  repo.requireAncestor(calibrationBase);
  if (
    currentPolicy.mode === "blocking" &&
    previous?.policy.mode === "report" &&
    comparisonBase
  ) {
    repo.requireAncestor(calibrationBase, comparisonBase);
  }
  const working = repo.workingSources();
  const registry = await designRegistry();
  const currentByFile = new Map<string, Finding[]>();
  async function inspect(path: string, source: string): Promise<Finding[]> {
    try {
      return path.endsWith(".css")
        ? await scanCss(path, source, registry, inspectUtility)
        : scanTypeScript(path, source, registry);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Unable to analyze ${path}: ${message}`, {
        cause: error,
      });
    }
  }
  for (const [path, source] of working)
    currentByFile.set(path, await inspect(path, source));
  const findings = [...currentByFile.values()].flat();

  let calibrationBaseline: Baseline | undefined;
  if (
    previous?.policy.mode !== "blocking" &&
    (!context.diagnostic || currentPolicy.mode === "report")
  ) {
    const calibrationFindings: Finding[] = [];
    for (const [path, source] of repo.historicSources(calibrationBase)) {
      const sameSource =
        working.get(path) === source ? currentByFile.get(path) : undefined;
      calibrationFindings.push(
        ...(sameSource ?? (await inspect(path, source))),
      );
    }
    calibrationBaseline = baselineFromFindings(calibrationFindings);
  }

  const mode = args.preview
    ? "preview-block"
    : context.diagnostic
      ? "report"
      : currentPolicy.mode;
  const scopedBaseline = baselineFromFindings(findings, exceptions);
  let result: ReturnType<typeof evaluateRatchet>;
  if (args.preview) {
    const allowed = calibrationBaseline ?? emptyBaseline;
    const previewPolicy: Policy = {
      ...currentPolicy,
      mode: "blocking",
      approval: "Local preview",
    };
    result = evaluateRatchet({
      findings,
      policy: previewPolicy,
      exceptions,
      previous: previous ?? {
        policy: currentPolicy,
        baseline: emptyBaseline,
        exceptions: emptyExceptions,
      },
      calibrationBaseline: allowed,
      baseline: pruneBaseline(allowed, scopedBaseline),
    });
  } else if (context.diagnostic && currentPolicy.mode === "blocking") {
    result = evaluateRatchet({
      findings,
      policy: { version: 1, mode: "report", calibrationBase },
      baseline: candidateBaseline,
      exceptions,
      calibrationBaseline: candidateBaseline,
    });
  } else {
    result = evaluateRatchet({
      findings,
      policy: currentPolicy,
      exceptions,
      previous,
      calibrationBaseline,
      baseline:
        args.prune && previous
          ? pruneBaseline(previous.baseline, scopedBaseline)
          : candidateBaseline,
    });
  }

  const allowed =
    previous?.policy.mode === "blocking"
      ? previous.baseline
      : (calibrationBaseline ?? candidateBaseline);
  const report = designReport({
    mode,
    calibrationBase,
    comparisonBase,
    files: working.size,
    currentExceptions: exceptions,
    previousExceptions: previous?.exceptions ?? emptyExceptions,
    allowed,
    result,
  });
  const formatted =
    args.format === "json"
      ? JSON.stringify(report, null, 2) + "\n"
      : formatDesignReport(report, args.all);
  if (args.output) {
    const output = resolve(repo.root, args.output);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, formatted);
    console.log(
      `Orbit design report saved to ${args.output} (${report.mode}, ${report.totals.total} findings).`,
    );
  } else {
    process.stdout.write(formatted);
  }
  if (
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.ORBIT_DESIGN_REPORT === "1" &&
    !args.output
  ) {
    const artifact = resolve(repo.root, ".runtime/design-report.json");
    mkdirSync(dirname(artifact), { recursive: true });
    writeFileSync(artifact, JSON.stringify(report, null, 2) + "\n");
  }
  if (args.prune && result.issues.length === 0) {
    writeFileSync(
      resolve(repo.root, baselinePath),
      JSON.stringify(result.expectedBaseline, null, 2) + "\n",
    );
  }
  const active =
    args.preview ||
    (!context.diagnostic &&
      (mode !== "report" || previous?.policy.mode === "blocking"));
  if (active && (result.issues.length > 0 || report.totals.new > 0))
    process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
