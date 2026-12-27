import { describe, expect, it } from "vitest";
import {
  baselineFromFindings,
  emptyBaseline,
  emptyExceptions,
  evaluateRatchet,
  findingKey,
  parseBaseline,
  parseExceptions,
  parsePolicy,
  pruneBaseline,
} from "./ratchet.ts";

const calibrationBase = "a".repeat(40);
const report = { version: 1, mode: "report", calibrationBase };
const blocking = {
  ...report,
  mode: "blocking",
  approval: "review://ods03/day5",
};

const css = {
  path: "apps/web/src/modules/inventory/details.module.css",
  anchor: "rule:.field",
  line: 4,
  column: 3,
  rule: "literal-spacing",
  subject: "padding",
  value: "13px",
  suggestion: "Use var(--ods-space-12).",
  severity: "violation",
};
const other = { ...css, value: "15px", line: 7 };
const exceptionsFor = (finding) => ({
  version: 1,
  entries: [
    {
      key: findingKey(finding),
      reason: "Width is set by the approved layout.",
      owner: "Studio",
      decision: "review://ods03/studio/1",
    },
  ],
});
const empty = { baseline: emptyBaseline, exceptions: emptyExceptions };
const previous = (baseline, policy = blocking) => ({
  ...empty,
  baseline,
  policy,
});

describe("design debt ratchet", () => {
  it("preserves identity when line and column change and counts an added copy", () => {
    const baseline = baselineFromFindings([css]);
    const reformatted = { ...css, line: 18, column: 5 };
    const result = evaluateRatchet({
      ...empty,
      findings: [reformatted, { ...reformatted, line: 21 }],
      baseline,
      policy: blocking,
      previous: previous(baseline),
    });

    expect(findingKey(reformatted)).toEqual(findingKey(css));
    expect(result.findings.map(({ status }) => status)).toEqual([
      "known",
      "new",
    ]);
    expect(result.expectedBaseline).toEqual(baseline);
    expect(result.issues).toEqual([]);
  });

  it("rejects baseline expansion even when the total count stays the same", () => {
    const trusted = baselineFromFindings([css]);
    const replaced = baselineFromFindings([other]);
    const result = evaluateRatchet({
      ...empty,
      findings: [other],
      baseline: replaced,
      policy: blocking,
      previous: previous(trusted),
    });

    expect(result.findings[0].status).toBe("new");
    expect(result.expectedBaseline).toEqual(emptyBaseline);
    expect(result.issues).toEqual([
      expect.stringContaining("Unauthorized baseline expansion"),
    ]);
  });

  it("detects counter manipulation using the trusted occurrence count", () => {
    const trusted = baselineFromFindings([css]);
    const duplicates = [css, { ...css, line: 5 }];
    const result = evaluateRatchet({
      ...empty,
      findings: duplicates,
      baseline: baselineFromFindings(duplicates),
      policy: blocking,
      previous: previous(trusted),
    });

    expect(result.findings.map(({ status }) => status)).toEqual([
      "known",
      "new",
    ]);
    expect(result.issues).toEqual([
      expect.stringContaining("has 2, trusted count is 1"),
    ]);
  });

  it("prunes repaired occurrences and cannot reintroduce them after acceptance", () => {
    const trusted = baselineFromFindings([css, { ...css, line: 8 }]);
    const current = baselineFromFindings([css, other]);
    const reduced = pruneBaseline(trusted, current);
    const stale = evaluateRatchet({
      ...empty,
      findings: [css, other],
      baseline: trusted,
      policy: blocking,
      previous: previous(trusted),
    });

    expect(reduced).toEqual(baselineFromFindings([css]));
    expect(stale.issues).toEqual([
      expect.stringContaining("Resolved baseline count must be pruned"),
    ]);

    const restored = evaluateRatchet({
      ...empty,
      findings: [css, { ...css, line: 8 }],
      baseline: trusted,
      policy: blocking,
      previous: previous(reduced),
      calibrationBaseline: trusted,
    });
    expect(restored.findings.map(({ status }) => status)).toEqual([
      "known",
      "new",
    ]);
    expect(restored.issues).toEqual([
      expect.stringContaining("Unauthorized baseline expansion"),
    ]);
  });

  it("rejects removing an allowance while its occurrence remains", () => {
    const trusted = baselineFromFindings([css]);
    const result = evaluateRatchet({
      ...empty,
      findings: [css],
      policy: blocking,
      previous: previous(trusted),
    });

    expect(result.issues).toEqual([
      expect.stringContaining("Baseline removed unresolved findings"),
    ]);
  });

  it("applies an exact exception once and reports a duplicate", () => {
    const exceptions = exceptionsFor(css);
    const result = evaluateRatchet({
      ...empty,
      findings: [
        other,
        { ...css, line: 8 },
        css,
        { ...css, severity: "review", line: 2 },
      ],
      exceptions,
      policy: blocking,
      previous: { ...previous(emptyBaseline), exceptions },
    });

    expect(result.findings.map(({ status }) => status)).toEqual([
      "review",
      "exception",
      "new",
      "new",
    ]);
    expect(result.issues).toEqual([
      expect.stringContaining("identifies 2 occurrences and covers only one"),
    ]);
    expect(baselineFromFindings([css, css], exceptions)).toEqual(
      baselineFromFindings([css]),
    );
  });

  it("does not apply an exception to a different structural location", () => {
    const result = evaluateRatchet({
      ...empty,
      findings: [{ ...css, anchor: "rule:.other" }],
      exceptions: exceptionsFor(css),
      policy: blocking,
      previous: { ...previous(emptyBaseline), exceptions: exceptionsFor(css) },
    });

    expect(result.findings[0].status).toBe("new");
    expect(result.issues).toEqual([
      expect.stringContaining("Exception no longer identifies a finding"),
    ]);
  });

  it.each([report, blocking])(
    "requires the trusted exception before blocking with the previous $mode mode",
    (policy) => {
      const exceptions = exceptionsFor(css);
      const calibrationBaseline = baselineFromFindings([css]);
      const untrusted = evaluateRatchet({
        ...empty,
        findings: [css, other],
        exceptions: exceptionsFor(other),
        policy: blocking,
        previous: previous(calibrationBaseline, policy),
        baseline: calibrationBaseline,
        calibrationBaseline,
      });
      expect(untrusted.findings.map(({ status }) => status)).toEqual([
        "known",
        "new",
      ]);
      expect(untrusted.issues).toEqual([
        expect.stringContaining("differs from the trusted policy"),
      ]);

      const trusted = evaluateRatchet({
        ...empty,
        findings: [css],
        exceptions,
        policy: blocking,
        previous: { ...previous(calibrationBaseline, policy), exceptions },
        calibrationBaseline,
      });
      expect(trusted.findings.map(({ status }) => status)).toEqual([
        "exception",
      ]);
      expect(trusted.issues).toEqual([]);

      const rewritten = evaluateRatchet({
        ...empty,
        findings: [css],
        exceptions: {
          version: 1,
          entries: [{ ...exceptions.entries[0], owner: "Unreviewed" }],
        },
        policy: blocking,
        previous: { ...previous(calibrationBaseline, policy), exceptions },
        baseline: calibrationBaseline,
        calibrationBaseline,
      });
      expect(rewritten.findings.map(({ status }) => status)).toEqual(["known"]);
      expect(rewritten.issues).toEqual([
        expect.stringContaining("differs from the trusted policy"),
      ]);
    },
  );

  it("allows reporting before approval and uses the independent calibration scan", () => {
    const calibrationBaseline = baselineFromFindings([css]);
    const result = evaluateRatchet({
      ...empty,
      policy: report,
      findings: [css, other],
      calibrationBaseline,
    });

    expect(result.expectedBaseline).toEqual(calibrationBaseline);
    expect(result.findings.map(({ status }) => status)).toEqual([
      "known",
      "new",
    ]);
    expect(result.issues).toEqual([]);
  });

  it("allows first activation from the fixed report policy and the calibrated findings", () => {
    const calibrationBaseline = baselineFromFindings([css]);
    const result = evaluateRatchet({
      ...empty,
      findings: [css, other],
      baseline: calibrationBaseline,
      policy: blocking,
      previous: previous(emptyBaseline, report),
      calibrationBaseline,
    });

    expect(result.issues).toEqual([]);
    expect(result.findings.map(({ status }) => status)).toEqual([
      "known",
      "new",
    ]);
  });

  it("reports calibration drift and rejects policy downgrade", () => {
    const findings = [css];
    const baseline = baselineFromFindings(findings);
    const downgrade = evaluateRatchet({
      ...empty,
      findings,
      baseline,
      policy: { ...report, calibrationBase: "b".repeat(40) },
      previous: previous(baseline),
    });
    const switchedCalibration = evaluateRatchet({
      ...empty,
      findings,
      baseline,
      policy: { ...blocking, calibrationBase: "b".repeat(40) },
      previous: previous(emptyBaseline, report),
      calibrationBaseline: baseline,
    });

    expect(downgrade.issues).toEqual([
      expect.stringContaining("differs from the trusted policy"),
      expect.stringContaining("cannot downgrade"),
    ]);
    expect(switchedCalibration.issues).toEqual([
      expect.stringContaining("differs from the trusted policy"),
    ]);
  });

  it("does not bootstrap from the candidate baseline or missing policy", () => {
    const findings = [css];
    const baseline = baselineFromFindings(findings);
    const missingPolicy = evaluateRatchet({
      ...empty,
      policy: blocking,
      findings,
      baseline,
      calibrationBaseline: baseline,
    });
    const missingSeed = evaluateRatchet({
      ...empty,
      findings,
      baseline,
      policy: blocking,
      previous: previous(emptyBaseline, report),
    });

    expect(missingPolicy.issues).toEqual([
      expect.stringContaining("trusted previous policy in Git"),
    ]);
    expect(missingSeed.issues).toEqual([
      expect.stringContaining("requires the scanned calibration baseline"),
      expect.stringContaining("Unauthorized baseline expansion"),
    ]);
    expect(missingSeed.findings[0].status).toBe("new");
  });
});

describe("design ratchet input formats", () => {
  it("serializes the same ordered counts independent of scan order", () => {
    const first = baselineFromFindings([other, css, other]);
    const second = baselineFromFindings([css, other, other]);
    expect(parseBaseline(JSON.parse(JSON.stringify(first)))).toEqual(second);
  });

  it("rejects duplicate or unordered entries and invalid counts", () => {
    const { entries } = baselineFromFindings([css, other]);
    expect(() =>
      parseBaseline({ version: 1, entries: [entries[0], entries[0]] }),
    ).toThrow("sorted and have unique keys");
    expect(() =>
      parseBaseline({ version: 1, entries: [...entries].reverse() }),
    ).toThrow("sorted and have unique keys");
    for (const count of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, "1"]) {
      expect(() =>
        parseBaseline({ version: 1, entries: [{ ...entries[0], count }] }),
      ).toThrow("positive safe integer");
    }
  });

  it("requires complete exact exceptions and rejects path traversal", () => {
    const exceptions = exceptionsFor(css);
    expect(parseExceptions(exceptions)).toEqual(exceptions);
    const [exception] = exceptions.entries;
    expect(() =>
      parseExceptions({
        version: 1,
        entries: [{ ...exception, owner: "" }],
      }),
    ).toThrow("owner must be a non-empty");
    expect(() =>
      parseExceptions({
        version: 1,
        entries: [{ ...exception, module: "inventory" }],
      }),
    ).toThrow("must contain exactly");
    expect(() =>
      parseExceptions(
        exceptionsFor({ ...css, path: "apps/web/src/../globals.css" }),
      ),
    ).toThrow("exact repository-relative web path");
  });

  it("requires the fixed calibration SHA in both modes and approval for activation", () => {
    expect(parsePolicy(report)).toEqual(report);
    expect(parsePolicy(blocking)).toEqual(blocking);
    expect(() => parsePolicy({ version: 1, mode: "report" })).toThrow(
      "must contain exactly",
    );
    expect(() => parsePolicy({ ...report, calibrationBase: "HEAD" })).toThrow(
      "full Git object ID",
    );
    expect(() =>
      parsePolicy({ ...report, calibrationBase: "0".repeat(40) }),
    ).toThrow("full Git object ID");
    expect(() => parsePolicy({ ...blocking, approval: "" })).toThrow(
      "approval",
    );
  });
});
