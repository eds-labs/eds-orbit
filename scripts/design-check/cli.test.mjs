import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { comparisonRef, DesignRepository } from "./repository.ts";

const cli = fileURLToPath(new URL("../design-check.ts", import.meta.url));
const tsx = import.meta.resolve("tsx");
const cssPath = "apps/web/src/app/sample.css";
const checkDirectory = "scripts/design-check";
const policyPath = `${checkDirectory}/policy.json`;
const baselinePath = `${checkDirectory}/baseline.json`;

function fixture(run) {
  const cwd = mkdtempSync(join(tmpdir(), "orbit-design-gate-"));
  function git(...args) {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  function write(path, content) {
    const file = join(cwd, path);
    mkdirSync(file.slice(0, file.lastIndexOf("/")), { recursive: true });
    writeFileSync(
      file,
      typeof content === "string"
        ? content
        : JSON.stringify(content, null, 2) + "\n",
    );
  }
  function stageCommit(message) {
    git("add", ".");
    git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  }
  function setMain(sha) {
    git("update-ref", "refs/remotes/origin/main", sha);
  }
  function check(...args) {
    const env = { ...process.env };
    delete env.GITHUB_ACTIONS;
    delete env.ORBIT_DESIGN_REPORT;
    const result = spawnSync(
      process.execPath,
      ["--import", tsx, cli, "--format", "json", ...args],
      {
        cwd,
        env,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    if (result.error) throw result.error;
    return {
      status: result.status,
      stderr: result.stderr,
      report: result.stdout ? JSON.parse(result.stdout) : undefined,
    };
  }
  try {
    git("init");
    git("config", "user.name", "Synthetic design fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "core.hooksPath", "/dev/null");
    git("config", "commit.gpgsign", "false");
    write(cssPath, ".task { gap: 17px; }\n");
    const seed = stageCommit("Fixture calibration tree");
    write(policyPath, { version: 1, mode: "report", calibrationBase: seed });
    write(`${checkDirectory}/exceptions.json`, { version: 1, entries: [] });
    const reporting = stageCommit("Fixture report policy");
    setMain(reporting);
    return run({
      cwd,
      git,
      write,
      stageCommit,
      setMain,
      check,
      seed,
      reporting,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("Orbit design check command and Git references", () => {
  it("uses the previous main tip in CI and keeps other push jobs diagnostic", () => {
    const prior = "a".repeat(40);
    const after = "b".repeat(40);
    const env = {
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_EVENT_PATH: "fixture.json",
    };
    expect(comparisonRef(env, () => ({ before: prior, after }))).toEqual({
      ref: prior,
      diagnostic: false,
    });
    expect(
      comparisonRef({ ...env, GITHUB_REF: "refs/heads/topic" }, () => ({})),
    ).toEqual({ ref: null, diagnostic: true });
    expect(
      comparisonRef({ ...env, GITHUB_EVENT_NAME: "pull_request" }, () => ({
        pull_request: { base: { sha: prior } },
      })),
    ).toEqual({ ref: prior, diagnostic: false });
    expect(() =>
      comparisonRef(env, () => ({ before: "0".repeat(40) })),
    ).toThrow("Missing previous commit SHA");
  });

  it("excludes only registered generated outputs from production source", () =>
    fixture(({ cwd, write, stageCommit }) => {
      const tokenOutput =
        "apps/web/src/platform/design-tokens/appearance.generated.css";
      const localStyles = "apps/web/src/vendor/local.generated.css";
      const css = ".local { gap: 81px; }";
      write(tokenOutput, css);
      write(localStyles, css);
      const repo = new DesignRepository(cwd);
      expect([...repo.workingSources().keys()]).toEqual([cssPath, localStyles]);
      const committed = stageCommit("Design source ownership fixture");
      expect([...repo.historicSources(committed).keys()]).toEqual([
        cssPath,
        localStyles,
      ]);
    }));

  it("reports new untracked source and deterministic previews without staging or writing a baseline", () =>
    fixture(({ cwd, write, git, check, seed }) => {
      write(cssPath, "/* formatting */\n.task {\n  gap : 17px;\n}\n");
      write(
        "apps/web/src/modules/sample/untracked.css",
        ".warning { margin: 81px; }",
      );
      const dirty = git("status", "--porcelain=v1", "--untracked-files=all");
      const report = check();
      expect(report.stderr).toBe("");
      expect(report.status).toBe(0);
      expect(report.report).toMatchObject({
        mode: "report",
        calibrationBase: seed,
        totals: { known: 1, new: 1 },
        byModule: expect.arrayContaining([
          expect.objectContaining({ name: "sample", new: 1 }),
        ]),
      });
      expect(check()).toEqual(report);
      const preview = check("--preview-block");
      expect(preview.stderr).toBe("");
      expect(preview.status).toBe(1);
      expect(preview.report.mode).toBe("preview-block");
      expect(git("status", "--porcelain=v1", "--untracked-files=all")).toBe(
        dirty,
      );

      const snapshot = new DesignRepository(cwd).historicSources(seed);
      expect([...snapshot]).toEqual([[cssPath, ".task { gap: 17px; }\n"]]);
    }));

  it("blocks expansion and downgrade, prunes only resolved counts, and detects reintroduction", () =>
    fixture(({ cwd, write, stageCommit, setMain, check, seed }) => {
      const proposed = check("--preview-block").report.proposedBaseline;
      write(baselinePath, proposed);
      const blocking = {
        version: 1,
        mode: "blocking",
        calibrationBase: seed,
        approval: "Synthetic approved change",
      };
      write(policyPath, blocking);
      expect(check().status).toBe(0);
      setMain(stageCommit("Fixture activates gate"));

      write(cssPath, ".task { gap: 17px; gap: 17px; }");
      const duplicate = check();
      expect(duplicate.status).toBe(1);
      expect(duplicate.report.totals).toMatchObject({ known: 1, new: 1 });
      write(baselinePath, {
        version: 1,
        entries: [{ ...proposed.entries[0], count: 2 }],
      });
      expect(check().report.issues.join(" ")).toContain(
        "Unauthorized baseline expansion",
      );

      write(policyPath, { version: 1, mode: "report", calibrationBase: seed });
      expect(check().status).toBe(1);
      expect(check().report.issues.join(" ")).toContain("cannot downgrade");

      write(policyPath, blocking);
      write(baselinePath, proposed);
      write(cssPath, ".task { gap: 0; }");
      expect(check().report.issues.join(" ")).toContain("must be pruned");
      expect(check("--prune").status).toBe(0);
      expect(
        JSON.parse(readFileSync(join(cwd, baselinePath), "utf8")).entries,
      ).toEqual([]);
      setMain(stageCommit("Fixture removes resolved debt"));

      write(cssPath, ".task { gap: 17px; }");
      const reintroduced = check();
      expect(reintroduced.status).toBe(1);
      expect(reintroduced.report.totals).toMatchObject({ known: 0, new: 1 });
    }));
});
