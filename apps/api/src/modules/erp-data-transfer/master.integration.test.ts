import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authDb,
  scoped,
  scopedRead,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { masterAdapters } from "./master.ts";
import { applyTransfer, planTransfer, type Options } from "./transfer.ts";
import type { Dataset } from "./types.ts";

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("ERP CSV linked master data", () => {
  const userId = randomUUID();
  let scope: Scope;

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_INVENTORY", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    await authDb.user.create({
      data: {
        id: userId,
        name: "Synthetic ERP master importer",
        email: `${userId}@example.invalid`,
      },
    });
    const { id: workspaceId } = await authDb.workspace.create({
      data: {
        name: "Synthetic ERP CSV master data",
        members: { create: { userId, role: "owner" } },
      },
    });
    const { id: projectId } = await authDb.project.create({
      data: { workspaceId, name: "Synthetic ERP CSV project" },
    });
    scope = { userId, workspaceId, projectId, role: "owner" };
    await scoped(workspaceId, projectId, (tx) =>
      tx.projectModule.create({
        data: {
          workspaceId,
          projectId,
          moduleId: "inventory",
          moduleVersion: "1.0.0",
          enabled: true,
        },
      }),
    );
  });

  afterAll(async () => {
    if (scope)
      await authDb.workspace.delete({ where: { id: scope.workspaceId } });
    await authDb.user.deleteMany({ where: { id: userId } });
    vi.unstubAllEnvs();
  });

  function transferOptions(
    dataset: Dataset,
    mapping: Record<string, string>,
    sourceSystem?: string,
  ): Options {
    return {
      dataset,
      mapping,
      sourceSystem,
      clearEmpty: false,
      delimiter: ";",
      spreadsheetEscaped: false,
    };
  }

  async function importCsv(options: Options, csv: string) {
    const adapter = masterAdapters[options.dataset]!;
    const preview = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      planTransfer(tx, scope, adapter, options, csv),
    );
    expect(preview.entries.map(({ row }) => row.issues)).toEqual(
      Array.from({ length: preview.entries.length }, () => []),
    );
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const accepted = await planTransfer(tx, scope, adapter, options, csv);
      expect(accepted.fingerprint).toBe(preview.fingerprint);
      await applyTransfer(tx, scope, adapter, options, randomUUID(), accepted);
    });
    return preview.counts;
  }

  function exported(dataset: Dataset) {
    return scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      masterAdapters[dataset]!.list(tx, scope),
    );
  }

  it("imports ordered dependencies, updates a customer and links a supplier by foreign ID", async () => {
    await importCsv(
      transferOptions("customerGroups", { code: "Gruppe", name: "Titel" }),
      "Gruppe;Titel\nRETAIL;Retail",
    );
    const customerOptions = transferOptions(
      "customers",
      {
        sourceId: "Nummer",
        name: "Firma",
        groupCode: "Gruppe",
        industry: "Branche",
      },
      "Demo ERP",
    );
    const customerCsv =
      "Nummer;Firma;Gruppe;Branche\n00007;Nordlicht Werkstatt;RETAIL;Tools";
    expect(await importCsv(customerOptions, customerCsv)).toMatchObject({
      new: 1,
    });
    expect(await importCsv(customerOptions, customerCsv)).toMatchObject({
      unchanged: 1,
    });
    expect(
      await importCsv(customerOptions, customerCsv.replace("Tools", "Service")),
    ).toMatchObject({ update: 1 });
    expect(await exported("customers")).toEqual([
      expect.objectContaining({
        number: "1",
        groupCode: "RETAIL",
        name: "Nordlicht Werkstatt",
        industry: "Service",
      }),
    ]);
    await importCsv(
      transferOptions(
        "suppliers",
        { sourceId: "Alt-ID", name: "Firma" },
        "Demo ERP",
      ),
      "Alt-ID;Firma\n00002;Werkzeughandel Nord",
    );

    const categoryOptions = transferOptions("categories", {
      categoryNumber: "Nr",
      name: "Titel",
      parentNumber: "Obergruppe",
    });
    await importCsv(categoryOptions, "Nr;Titel;Obergruppe\nTOOLS;Werkzeuge;");
    await importCsv(
      categoryOptions,
      "Nr;Titel;Obergruppe\nDRILLS;Bohrer;TOOLS",
    );
    const articleOptions = transferOptions("articles", {
      sku: "Art",
      name: "Bezeichnung",
      baseUnitCode: "Einheit",
      categoryNumbers: "Kategorien",
      primaryCategoryNumber: "Hauptkategorie",
      active: "Aktiv",
    });
    const articleCsv =
      "Art;Bezeichnung;Einheit;Kategorien;Hauptkategorie;Aktiv\n001-A;Bohrer;piece;DRILLS|TOOLS;DRILLS;true";
    const before = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      planTransfer(
        tx,
        scope,
        masterAdapters.articles!,
        articleOptions,
        articleCsv,
      ),
    );
    expect(before.counts.new).toBe(1);
    expect(await exported("articles")).toEqual([]);
    expect(await importCsv(articleOptions, articleCsv)).toMatchObject({
      new: 1,
    });
    expect(await exported("articles")).toEqual([
      expect.objectContaining({
        sku: "001-A",
        categoryNumbers: "DRILLS|TOOLS",
        primaryCategoryNumber: "DRILLS",
        active: "true",
      }),
    ]);

    await importCsv(
      transferOptions("supplierArticles", {
        supplierSourceSystem: "Quelle",
        supplierSourceId: "Alt-ID",
        articleSku: "Art",
        supplierSku: "Lieferant-Art",
      }),
      "Quelle;Alt-ID;Art;Lieferant-Art\nDemo ERP;00002;001-A;00398",
    );
    expect(await exported("supplierArticles")).toEqual([
      expect.objectContaining({
        articleSku: "001-A",
        supplierSku: "00398",
        supplierNumber: "1",
      }),
    ]);
  });

  it("creates two variants in one new group and previews a repeat as unchanged", async () => {
    const fixture = {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    };
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const { id: groupId } = await tx.inventoryAttributeGroup.create({
        data: {
          ...fixture,
          id: randomUUID(),
          code: "TEST-COLORS",
          name: "Synthetic Colors",
        },
      });
      const { id: definitionId } = await tx.inventoryAttributeDefinition.create(
        {
          data: {
            ...fixture,
            id: randomUUID(),
            groupId,
            code: "COLOR",
            name: "Color",
            kind: "single",
            variantAxis: true,
          },
        },
      );
      await tx.inventoryAttributeOption.createMany({
        data: ["RED", "BLUE"].map((code) => ({
          ...fixture,
          id: randomUUID(),
          code,
          name: code,
          definitionId,
        })),
      });
    });
    await importCsv(
      transferOptions("categories", { categoryNumber: "Nr", name: "Titel" }),
      "Nr;Titel\nVARIANT-LAMP;Lamps",
    );
    const options = transferOptions("variants", {
      sku: "SKU",
      name: "Artikel",
      groupCode: "Gruppe",
      groupName: "Titel",
      baseUnitCode: "Einheit",
      options: "Optionen",
      active: "Aktiv",
      categoryNumbers: "Kategorien",
      primaryCategoryNumber: "Hauptkategorie",
    });
    const csv = [
      "SKU;Artikel;Gruppe;Titel;Einheit;Optionen;Aktiv;Kategorien;Hauptkategorie",
      "COLOR-001;Red lamp;LAMP;Lamp;piece;color=red;true;VARIANT-LAMP;VARIANT-LAMP",
      "COLOR-002;Blue lamp;LAMP;Lamp;piece;color=blue;true;VARIANT-LAMP;VARIANT-LAMP",
    ].join("\n");
    expect(await importCsv(options, csv)).toMatchObject({ new: 2 });
    expect(await importCsv(options, csv)).toMatchObject({ unchanged: 2 });
    expect(await exported("variants")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sku: "COLOR-001",
          options: "COLOR=RED",
          groupCode: "LAMP",
          active: "true",
          primaryCategoryNumber: "VARIANT-LAMP",
        }),
        expect.objectContaining({
          sku: "COLOR-002",
          options: "COLOR=BLUE",
          groupCode: "LAMP",
          active: "true",
          primaryCategoryNumber: "VARIANT-LAMP",
        }),
      ]),
    );
  });

  it("detects category cycles formed only by applying two edits together", async () => {
    const options = transferOptions("categories", {
      categoryNumber: "Nr",
      name: "Titel",
      parentNumber: "Obergruppe",
    });
    await importCsv(
      options,
      "Nr;Titel;Obergruppe\nCYCLE-A;Category A;\nCYCLE-B;Category B;",
    );
    const cycle = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      planTransfer(
        tx,
        scope,
        masterAdapters.categories!,
        options,
        "Nr;Titel;Obergruppe\nCYCLE-A;Category A;CYCLE-B\nCYCLE-B;Category B;CYCLE-A",
      ),
    );
    expect(cycle.counts.error).toBe(2);
    expect(
      cycle.entries.every(({ row }) =>
        row.issues.some(({ message }) => message === "CATEGORY_CYCLE"),
      ),
    ).toBe(true);
    expect(
      (await exported("categories")).filter(({ categoryNumber }) =>
        categoryNumber.startsWith("CYCLE"),
      ),
    ).toEqual([
      expect.objectContaining({ parentNumber: "" }),
      expect.objectContaining({ parentNumber: "" }),
    ]);
  });
});
