import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  inspectInventoryIdentities,
  preflightOptions,
  summarizeInventory,
} from "./inventory-identity-preflight.ts";

const workspaceId = "00000000-0000-0000-0000-000000000001";
const projectId = "00000000-0000-0000-0000-000000000002";
const scope = { workspaceId, projectId };

const article = (id, sku, unit, ean = null, override = {}) => ({
  ...scope,
  id,
  sku,
  unit,
  ean,
  ...override,
});

describe("inventory identity preflight", () => {
  it("reports divergent scope, legacy case, whitespace, units and equivalent GTINs", () => {
    const masters = [
      article("older-a", " Widget-ABC ", "piece", "00123456"),
      article("older-b", "widget-abc", "Stück", "00000000123456"),
      article("project-b", "WIDGET-ABC", " Piece ", "012345678905", {
        projectId: "project-b",
      }),
      article("separate-org", "WIDGET-ABC", "piece", null, {
        workspaceId: "org-b",
        projectId: "project-c",
      }),
      article("blank-sku", " \t ", "", "1234"),
      article("malformed-sku", "bad\u0007identifier", "piece"),
    ];
    const alternate = [
      {
        ...scope,
        id: "barcode-owner",
        articleId: "older-b",
        kind: "internal_barcode",
        value: "WIDGET-ABC",
      },
    ];
    const ref = [
      { ...scope, articleId: "older-a", kind: "sale_lines", count: 2 },
      { ...scope, articleId: null, kind: "sale_lines", count: 1 },
      { ...scope, articleId: "project-b", kind: "stock_movements", count: 1 },
    ];
    const report = summarizeInventory(
      masters,
      alternate,
      ref,
      { scope: null, details: true },
      true,
    );
    expect(report.skuCollisions.withinProject).toMatchObject({
      groups: 1,
      workspaces: 1,
      projects: 1,
      affectedGroups: [
        {
          articleIds: ["older-a", "older-b"],
          caseVariants: true,
          surroundingWhitespace: true,
          differentUnits: true,
        },
      ],
    });
    expect(report.skuCollisions.differentUnitsWithinProject.groups).toBe(1);
    expect(report.skuCollisions.acrossProjects).toMatchObject({
      groups: 1,
      projects: 3,
    });
    expect(report.skuCollisions.acrossProjectsWithinWorkspace).toMatchObject({
      groups: 1,
      projects: 2,
    });
    expect(report.skuCollisions.acrossWorkspaces).toMatchObject({
      groups: 1,
      workspaces: 2,
    });
    expect(report.identifierCollisions.gtinWithinProject).toMatchObject({
      groups: 1,
      records: 2,
    });
    expect(
      report.identifierCollisions.ambiguousScannerLookupWithinProject.groups,
    ).toBe(2);
    expect(report.observations.blankSku.records).toBe(1);
    expect(report.observations.invalidSku.records).toBe(1);
    expect(report.observations.gtinInvalidFormatOrLength.records).toBe(1);
    expect(report.observations.gtinInvalidCheckDigit.records).toBe(2);
    expect(report.observations.gtinWithLeadingZero.records).toBe(3);
    expect(
      report.observations.unitSpellings.spellingVariationGroups.groups,
    ).toBe(1);
    expect(report.references.sale_lines).toMatchObject({
      references: 3,
      unresolved: 1,
      articles: 1,
    });
    expect(report.referencesOnConflictingArticles.sale_lines).toMatchObject({
      references: 2,
      unresolved: 0,
      articles: 1,
    });
    expect(
      report.referencesOnConflictingArticles.stock_movements.references,
    ).toBe(0);
  });

  it("keeps compatible same-article aliases out of ambiguity and redacts default output", () => {
    const masters = [
      article(
        "sensitive-article-id",
        "PRIVATE-SKU",
        "Private Unit",
        "00123457",
      ),
    ];
    const alternate = [
      {
        ...scope,
        id: "sensitive-alternate-id",
        articleId: "sensitive-article-id",
        kind: "gtin",
        value: "00000000123457",
      },
    ];
    const report = summarizeInventory(masters, alternate, [], { scope }, true);
    expect(report.identifierCollisions.gtinWithinProject.groups).toBe(0);
    expect(
      report.identifierCollisions.ambiguousScannerLookupWithinProject.groups,
    ).toBe(0);
    expect(report.skuCollisions.acrossProjects).toBeNull();
    expect(report.scope).toEqual({
      coverage: "selected_project_rows_visible_to_role",
    });
    const output = JSON.stringify(report);
    for (const value of [
      "sensitive-article-id",
      "sensitive-alternate-id",
      "PRIVATE-SKU",
      "Private Unit",
      workspaceId,
      projectId,
      "00123457",
    ]) {
      expect(output).not.toContain(value);
    }
  });

  it("begins a read-only repeatable snapshot and fails closed on a denied database-wide read", async () => {
    const queries = [];
    const inaccessible = Object.assign(
      new Error("synthetic harmful underlying error"),
      { code: "42501" },
    );
    const client = {
      async query(sql) {
        queries.push(sql);
        if (sql.includes('FROM "InventoryArticle"')) throw inaccessible;
        return { rows: [] };
      },
    };
    await expect(
      inspectInventoryIdentities(client, { scope: null }),
    ).rejects.toBe(inaccessible);
    expect(queries[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(queries[2]).toBe("SET LOCAL row_security = off");
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  it("stops a scoped run when the selected project is unavailable", async () => {
    const queries = [];
    const client = {
      async query(sql, values) {
        queries.push({ sql, values });
        return { rowCount: 0, rows: [] };
      },
    };
    await expect(
      inspectInventoryIdentities(client, { scope }),
    ).rejects.toThrow();
    expect(queries).toHaveLength(5);
    expect(queries[2].values).toEqual([workspaceId, projectId]);
    expect(queries[3].sql).toContain("SELECT id FROM selected");
    expect(queries[4].sql).toBe("ROLLBACK");
  });

  it("requires a deliberate report scope", () => {
    expect(preflightOptions(["--all"])).toMatchObject({ scope: null });
    expect(
      preflightOptions([
        "--details",
        "--project",
        projectId,
        "--workspace",
        workspaceId,
      ]),
    ).toEqual({ scope, details: true });
    expect(() => preflightOptions([])).toThrow();
    expect(() => preflightOptions(["--all", "--project", projectId])).toThrow();
    expect(() => preflightOptions(["--all", "--workspace="])).toThrow();
    expect(() =>
      preflightOptions(["--project", projectId, "--workspace", "not-a-uuid"]),
    ).toThrow();
  });

  it("uses exit 2 without a connection environment and prints usage without connecting", () => {
    const env = { ...process.env };
    delete env.INVENTORY_PREFLIGHT_DATABASE_URL;
    const run = (...args) =>
      spawnSync(
        process.execPath,
        ["--import", "tsx", "scripts/inventory-identity-preflight.ts", ...args],
        { env, encoding: "utf8" },
      );
    expect(run("--help")).toMatchObject({
      status: 0,
      stdout: expect.stringContaining("--all"),
    });
    expect(run("--all")).toMatchObject({
      status: 2,
      stdout: "",
      stderr: expect.stringContaining("INVENTORY_PREFLIGHT_DATABASE_URL"),
    });
  });
});
