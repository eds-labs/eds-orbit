import type { Finding } from "./types.ts";

export type FindingKey = readonly [
  rule: string,
  path: string,
  anchor: string,
  subject: string,
  value: string,
];

type BaselineEntry = { key: FindingKey; count: number };
export type Baseline = { version: 1; entries: readonly BaselineEntry[] };

type ExceptionEntry = {
  key: FindingKey;
  reason: string;
  owner: string;
  decision: string;
};
export type Exceptions = { version: 1; entries: readonly ExceptionEntry[] };

export type Policy = { version: 1; calibrationBase: string } & (
  { mode: "report" } | { mode: "blocking"; approval: string }
);

export type ClassifiedFinding = Finding & {
  status: "review" | "exception" | "known" | "new";
};

export const emptyBaseline: Baseline = { version: 1, entries: [] };
export const emptyExceptions: Exceptions = { version: 1, entries: [] };

type RatchetInput = {
  findings: readonly Finding[];
  policy: Policy;
  baseline: Baseline;
  exceptions: Exceptions;
  previous?: { policy: Policy; baseline: Baseline; exceptions: Exceptions };
  calibrationBaseline?: Baseline;
};

function objectFields(
  value: unknown,
  fields: readonly string[],
  label: string,
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field))
  ) {
    throw new Error(`${label} must contain exactly ${fields.join(", ")}`);
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function parseKey(value: unknown, label: string): FindingKey {
  if (!Array.isArray(value) || value.length !== 5) {
    throw new Error(`${label} must be [rule, path, anchor, subject, value]`);
  }
  const [rule, path, anchor, subject, literal] = value.map((part, index) =>
    requiredText(part, `${label}[${index}]`),
  );
  if (
    !path.startsWith("apps/web/") ||
    path.includes("\\") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(
      `${label} must identify an exact repository-relative web path`,
    );
  }
  return [rule, path, anchor, subject, literal];
}

const keyId = (key: FindingKey): string => JSON.stringify(key);
const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

function parseEntries<T extends { key: FindingKey }>(
  value: unknown,
  label: string,
  parseEntry: (entry: unknown, label: string) => T,
): { version: 1; entries: T[] } {
  const { version, entries } = objectFields(
    value,
    ["version", "entries"],
    label,
  );
  if (version !== 1 || !Array.isArray(entries)) {
    throw new Error(`${label} must use version 1 and an entries array`);
  }
  let previous: string | undefined;
  return {
    version: 1,
    entries: entries.map((item, index) => {
      const entry = parseEntry(item, `${label}.entries[${index}]`);
      const id = keyId(entry.key);
      if (previous !== undefined && id <= previous) {
        throw new Error(`${label} entries must be sorted and have unique keys`);
      }
      previous = id;
      return entry;
    }),
  };
}

export function parseBaseline(
  value: unknown,
  label = "Design baseline",
): Baseline {
  return parseEntries(value, label, (entry, field) => {
    const { key, count } = objectFields(entry, ["key", "count"], field);
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 1
    ) {
      throw new Error(`${field}.count must be a positive safe integer`);
    }
    return { key: parseKey(key, `${field}.key`), count };
  });
}

export function parseExceptions(
  value: unknown,
  label = "Design exceptions",
): Exceptions {
  return parseEntries(value, label, (entry, field) => {
    const { key, reason, owner, decision } = objectFields(
      entry,
      ["key", "reason", "owner", "decision"],
      field,
    );
    return {
      key: parseKey(key, `${field}.key`),
      reason: requiredText(reason, `${field}.reason`),
      owner: requiredText(owner, `${field}.owner`),
      decision: requiredText(decision, `${field}.decision`),
    };
  });
}

export function parsePolicy(value: unknown, label = "Design policy"): Policy {
  const mode = (value as { mode?: unknown } | null)?.mode;
  if (mode !== "report" && mode !== "blocking") {
    throw new Error(`${label}.mode must be "report" or "blocking"`);
  }
  const fields = ["version", "mode", "calibrationBase"];
  if (mode === "blocking") fields.push("approval");
  const { version, calibrationBase, approval } = objectFields(
    value,
    fields,
    label,
  );
  if (version !== 1) throw new Error(`${label} must use version 1`);
  if (
    typeof calibrationBase !== "string" ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(calibrationBase) ||
    /^0+$/.test(calibrationBase)
  ) {
    throw new Error(`${label}.calibrationBase must be a full Git object ID`);
  }
  return mode === "report"
    ? { version, mode, calibrationBase }
    : {
        version,
        mode,
        calibrationBase,
        approval: requiredText(approval, `${label}.approval`),
      };
}

export function findingKey(finding: Finding): FindingKey {
  return [
    finding.rule,
    finding.path,
    finding.anchor,
    finding.subject,
    finding.value,
  ];
}

function countsByKey(baseline: Baseline): Map<string, number> {
  return new Map(baseline.entries.map(({ key, count }) => [keyId(key), count]));
}

export function baselineFromFindings(
  findings: readonly Finding[],
  exceptions: Exceptions = emptyExceptions,
): Baseline {
  const exemptions = new Set(exceptions.entries.map(({ key }) => keyId(key)));
  const current = new Map<string, BaselineEntry>();
  for (const finding of findings) {
    if (finding.severity === "review") continue;
    const key = findingKey(finding);
    const id = keyId(key);
    if (exemptions.delete(id)) continue;
    const occurrence = current.get(id);
    if (occurrence) {
      occurrence.count++;
    } else {
      current.set(id, { key, count: 1 });
    }
  }
  return {
    version: 1,
    entries: [...current]
      .sort(([a], [b]) => compareText(a, b))
      .map(([, entry]) => entry),
  };
}

export function pruneBaseline(previous: Baseline, current: Baseline): Baseline {
  const counts = countsByKey(current);
  return {
    version: 1,
    entries: previous.entries.flatMap(({ key, count }) => {
      const remaining = Math.min(count, counts.get(keyId(key)) ?? 0);
      return remaining ? [{ key, count: remaining }] : [];
    }),
  };
}

export function evaluateRatchet({
  findings,
  policy,
  baseline,
  exceptions,
  previous,
  calibrationBaseline,
}: RatchetInput): {
  findings: ClassifiedFinding[];
  expectedBaseline: Baseline;
  issues: string[];
} {
  const issues: string[] = [];
  if (previous && previous.policy.calibrationBase !== policy.calibrationBase) {
    issues.push(
      "The calibration Git object ID differs from the trusted policy.",
    );
  }
  if (previous?.policy.mode === "blocking" && policy.mode === "report") {
    issues.push(
      "The candidate cannot downgrade the active blocking policy to report.",
    );
  }
  if (policy.mode === "blocking" && !previous) {
    issues.push("Blocking requires a trusted previous policy in Git.");
  }
  if (
    policy.mode === "blocking" &&
    previous?.policy.mode === "report" &&
    !calibrationBaseline
  ) {
    issues.push(
      "Activating blocking requires the scanned calibration baseline.",
    );
  }

  const allowed =
    previous?.policy.mode === "blocking"
      ? previous.baseline
      : (calibrationBaseline ?? emptyBaseline);
  const allowance = countsByKey(allowed);

  const trustedExceptions = new Map(
    previous?.exceptions.entries.map((entry) => [keyId(entry.key), entry]),
  );
  const acceptedExceptions =
    policy.mode === "blocking" || previous?.policy.mode === "blocking"
      ? exceptions.entries.filter((entry) => {
          const trusted = trustedExceptions.get(keyId(entry.key));
          if (
            trusted?.reason === entry.reason &&
            trusted.owner === entry.owner &&
            trusted.decision === entry.decision
          )
            return true;
          issues.push(
            `Exception is absent from or differs from the trusted policy: ${keyId(entry.key)}`,
          );
          return false;
        })
      : exceptions.entries;
  const observed = countsByKey(baselineFromFindings(findings));
  for (const { key } of exceptions.entries) {
    const count = observed.get(keyId(key)) ?? 0;
    if (count === 0)
      issues.push(`Exception no longer identifies a finding: ${keyId(key)}`);
    if (count > 1)
      issues.push(
        `Exception identifies ${count} occurrences and covers only one: ${keyId(key)}`,
      );
  }
  const current = baselineFromFindings(findings, {
    ...exceptions,
    entries: acceptedExceptions,
  });
  const expectedBaseline = pruneBaseline(allowed, current);
  const supplied = countsByKey(baseline);
  const expected = countsByKey(expectedBaseline);

  for (const [id, count] of supplied) {
    if (count > (allowance.get(id) ?? 0)) {
      issues.push(
        `Unauthorized baseline expansion: ${id} has ${count}, trusted count is ${allowance.get(id) ?? 0}.`,
      );
    } else if (policy.mode === "blocking" && count > (expected.get(id) ?? 0)) {
      issues.push(
        `Resolved baseline count must be pruned: ${id} has ${count}, remaining count is ${expected.get(id) ?? 0}.`,
      );
    }
  }
  if (policy.mode === "blocking") {
    for (const [id, count] of expected) {
      if ((supplied.get(id) ?? 0) < count) {
        issues.push(
          `Baseline removed unresolved findings: ${id} has ${supplied.get(id) ?? 0}, remaining count is ${count}.`,
        );
      }
    }
  }

  const exceptionsLeft = new Set(
    acceptedExceptions.map(({ key }) => keyId(key)),
  );
  const classified = [...findings]
    .sort(
      (a, b) =>
        compareText(a.path, b.path) ||
        a.line - b.line ||
        a.column - b.column ||
        compareText(keyId(findingKey(a)), keyId(findingKey(b))),
    )
    .map((finding): ClassifiedFinding => {
      if (finding.severity === "review")
        return { ...finding, status: "review" };
      const id = keyId(findingKey(finding));
      if (exceptionsLeft.delete(id)) return { ...finding, status: "exception" };
      const available = allowance.get(id) ?? 0;
      if (available === 0) return { ...finding, status: "new" };
      allowance.set(id, available - 1);
      return { ...finding, status: "known" };
    });
  return { findings: classified, expectedBaseline, issues };
}
