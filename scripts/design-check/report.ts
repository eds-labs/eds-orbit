import { createRequire } from "node:module";
import boundaries from "../boundaries.json";
import {
  findingKey,
  type Baseline,
  type ClassifiedFinding,
  type Exceptions,
} from "./ratchet";

type Totals = Record<ClassifiedFinding["status"] | "total", number>;
type Group = { name: string } & Totals;
type Result = {
  findings: ClassifiedFinding[];
  issues: string[];
  expectedBaseline: Baseline;
};
type ReportInput = {
  mode: "report" | "preview-block" | "blocking";
  calibrationBase: string;
  comparisonBase: string | null;
  files: number;
  allowed: Baseline;
  currentExceptions: Exceptions;
  previousExceptions: Exceptions;
  result: Result;
};

const { classify } = createRequire(import.meta.url)("../boundaries.mjs") as {
  classify(path: string, zones: Record<string, string[]>): string | null;
};
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const counts = (): Totals => ({
  total: 0,
  known: 0,
  new: 0,
  exception: 0,
  review: 0,
});

function sourceGroup(path: string) {
  const zone = classify(path, boundaries.zones);
  if (zone?.startsWith("web-module:")) return zone.slice("web-module:".length);
  const local = path.split("/").slice(3);
  if (local[0] === "modules") return local[1] ?? "modules";
  if (local[0] === "platform") return `platform/${local[1] ?? "other"}`;
  return local[0] ?? "web";
}

function group(
  findings: readonly ClassifiedFinding[],
  key: (item: ClassifiedFinding) => string,
) {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const name = key(finding);
    const group = groups.get(name) ?? { name, ...counts() };
    group.total++;
    group[finding.status]++;
    groups.set(name, group);
  }
  return [...groups.values()].sort(
    (a, b) => b.new - a.new || b.known - a.known || compare(a.name, b.name),
  );
}

function exceptionChanges(current: Exceptions, previous: Exceptions) {
  const before = new Map(
    previous.entries.map((entry) => [JSON.stringify(entry.key), entry]),
  );
  const after = new Map(
    current.entries.map((entry) => [JSON.stringify(entry.key), entry]),
  );
  return {
    added: current.entries.filter(
      (entry) => !before.has(JSON.stringify(entry.key)),
    ),
    removed: previous.entries.filter(
      (entry) => !after.has(JSON.stringify(entry.key)),
    ),
    changed: current.entries.filter((entry) => {
      const match = before.get(JSON.stringify(entry.key));
      return (
        match &&
        (match.reason !== entry.reason ||
          match.owner !== entry.owner ||
          match.decision !== entry.decision)
      );
    }),
  };
}

export function designReport(input: ReportInput) {
  const { findings, issues, expectedBaseline } = input.result;
  const totals = counts();
  for (const finding of findings) {
    totals.total++;
    totals[finding.status]++;
  }
  const totalOccurrences = (baseline: Baseline) =>
    baseline.entries.reduce((sum, entry) => sum + entry.count, 0);
  return {
    version: 1,
    mode: input.mode,
    calibrationBase: input.calibrationBase,
    comparisonBase: input.comparisonBase,
    files: input.files,
    totals,
    resolved:
      totalOccurrences(input.allowed) - totalOccurrences(expectedBaseline),
    byModule: group(findings, (finding) => sourceGroup(finding.path)),
    byRule: group(findings, (finding) => finding.rule),
    exceptionChanges: exceptionChanges(
      input.currentExceptions,
      input.previousExceptions,
    ),
    issues,
    findings: findings.map((finding) => ({
      ...finding,
      key: findingKey(finding),
    })),
    proposedBaseline: expectedBaseline,
  };
}

export function formatDesignReport(
  report: ReturnType<typeof designReport>,
  all: boolean,
) {
  const { total, known, exception, review } = report.totals;
  const lines = [
    `Orbit design check (${report.mode}) — ${report.files} source files.`,
    `${total} findings: ${known} known, ${report.totals.new} new, ${exception} exceptions, ${review} for review. ${report.resolved} baseline occurrences removed.`,
  ];
  if (report.byModule.length) {
    lines.push("Migration priorities (new / known):");
    for (const item of report.byModule.slice(0, 10))
      lines.push(`  ${item.name}: ${item.new} / ${item.known}`);
  }
  if (report.byRule.length) {
    lines.push("Findings by rule (new / known / review / exception):");
    for (const item of report.byRule)
      lines.push(
        `  ${item.name}: ${item.new} / ${item.known} / ${item.review} / ${item.exception}`,
      );
  }
  const changes = report.exceptionChanges;
  if (changes.added.length || changes.removed.length || changes.changed.length)
    lines.push(
      `Exceptions changed: ${changes.added.length} added, ${changes.removed.length} removed, ${changes.changed.length} updated.`,
    );
  lines.push(...report.issues.map((issue) => `  Governance: ${issue}`));
  const actionable = all
    ? report.findings
    : report.findings.filter((finding) => finding.status === "new");
  for (const finding of all ? actionable : actionable.slice(0, 20)) {
    lines.push(
      `  ${finding.path}:${finding.line}:${finding.column} [${finding.rule}, ${finding.status}] ${finding.subject}: ${finding.value}. ${finding.suggestion}`,
    );
  }
  if (!all && actionable.length > 20)
    lines.push(
      `  ${actionable.length - 20} more new findings. Use --all or --format json for the complete inventory.`,
    );
  if (!all && !actionable.length && total)
    lines.push(
      "Use --all or --format json for locations and suggested replacements.",
    );
  return lines.join("\n") + "\n";
}
