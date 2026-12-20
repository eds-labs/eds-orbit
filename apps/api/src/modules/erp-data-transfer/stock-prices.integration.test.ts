import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { buildServer } from "../../server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../../platform/entitlements/entitlements.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.REDIS_URL);
const prefix = "/erp/data-transfer";
const warehouse = "CSV-BER";
const plainSku = "CSV-STOCK";
const variantSku = "CSV-VARIANT";
const validFrom = "2026-01-01";

describe.skipIf(!enabled)(
  "ERP CSV inventory and native price approvals",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let project: AdsProject;
    let articleId: string;
    let variantId: string;

    const post = (url: string, payload: object) =>
      app.inject({
        method: "POST",
        url: `/api/projects/${project.projectId}${url}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: project.cookies.owner,
        },
        payload,
      });
    async function okay<T>(request: ReturnType<typeof post>): Promise<T> {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    }
    function preview(
      dataset: string,
      mapping: Record<string, string>,
      csv: string,
    ) {
      return okay<{
        previewId: string;
        counts: { book: number; new: number };
        rows: unknown[];
      }>(post(`${prefix}/preview`, { dataset, delimiter: ";", mapping, csv }));
    }
    const apply = (previewId: string, csv: string) =>
      post(`${prefix}/apply`, { previewId, csv });

    beforeAll(async () => {
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      for (const module of ["INVENTORY", "SALES", "PURCHASING", "CRM"])
        vi.stubEnv(`ORBIT_${module}`, "true");
      const authentication = await buildServer();
      try {
        project = await createAdsProject({
          app: authentication,
          name: "Synthetic ERP CSV stock and prices",
        });
        await project.run((tx) =>
          tx.projectModule.createMany({
            data: ["inventory", "sales", "purchasing", "crm"].map(
              (moduleId) => ({
                workspaceId: project.workspaceId,
                projectId: project.projectId,
                moduleId,
                moduleVersion: "1.0.0",
                enabled: true,
                changedBy: project.ids.owner,
              }),
            ),
          }),
        );
      } finally {
        await authentication.close();
      }
      vi.stubEnv("ORBIT_ERP_DATA_TRANSFER_PROJECTS", project.projectId);
      const defaults = defaultEntitlements();
      setEntitlementsResolver((workspaceId) =>
        workspaceId === project.workspaceId
          ? {
              ...defaults,
              modulesAllowed: new Set([
                ...(defaults.modulesAllowed ?? []),
                "purchasing",
              ]),
              license: {
                ...defaults.license!,
                modules: { ...defaults.license!.modules, purchasing: "active" },
              },
            }
          : defaults,
      );
      app = await buildServer();
      const article = await okay<{ id: string }>(
        post("/inventory/articles", {
          sku: plainSku,
          name: "Standalone test article",
          baseUnitCode: "piece",
          activate: true,
        }),
      );
      articleId = article.id;
      const typeGroup = await okay<{ id: string }>(
        post("/inventory/attribute-groups", {
          code: "csv-colors",
          name: "CSV Colors",
        }),
      );
      const color = await okay<{ id: string }>(
        post("/inventory/attributes", {
          code: "csv-color",
          name: "Color",
          kind: "single",
          variantAxis: true,
          groupId: typeGroup.id,
        }),
      );
      const option = await okay<{ id: string }>(
        post(`/inventory/attributes/${color.id}/options`, {
          code: "blue",
          name: "Blue",
        }),
      );
      const { group } = await okay<{ group: { id: string; version: number } }>(
        post("/inventory/variant-groups", {
          code: "CSV-VARIANTS",
          name: "CSV variant group",
          baseUnitCode: "piece",
          axisIds: [color.id],
        }),
      );
      const variants = await okay<{ variants: { articleId: string }[] }>(
        post(`/inventory/variant-groups/${group.id}/apply`, {
          version: group.version,
          activate: true,
          variants: [{ sku: variantSku, optionIds: [option.id] }],
        }),
      );
      variantId = variants.variants[0]!.articleId;
    });

    afterAll(async () => {
      await app?.close();
      await project?.cleanup();
      setEntitlementsResolver();
      vi.unstubAllEnvs();
      await closeDatabase();
    });

    it("books opening stock exactly once across standalone and variant warehouse positions", async () => {
      const mapping = { sku: "Code", location: "Warehouse", quantity: "Qty" };
      const csv = `Code;Warehouse;Qty\n${plainSku};${warehouse};7\n${variantSku};${warehouse};12\n${variantSku};CSV-HAM;4`;
      const reviewed = await preview("openingStock", mapping, csv);
      expect(reviewed.counts.book).toBe(3);
      await expect(
        project.run((tx) => tx.financeStockItem.count()),
      ).resolves.toBe(0);
      const first = await okay(apply(reviewed.previewId, csv));
      const replay = await okay(apply(reviewed.previewId, csv));
      expect(replay).toEqual(first);
      const balances = await project.run((tx) =>
        tx.financeStockItem.findMany({
          orderBy: [{ sku: "asc" }, { location: "asc" }],
          select: { articleId: true, sku: true, location: true, onHand: true },
        }),
      );
      expect(balances).toEqual([
        { articleId, sku: plainSku, location: warehouse, onHand: 7 },
        {
          articleId: variantId,
          sku: variantSku,
          location: warehouse,
          onHand: 12,
        },
        {
          articleId: variantId,
          sku: variantSku,
          location: "CSV-HAM",
          onHand: 4,
        },
      ]);
      await expect(
        project.run((tx) => tx.financeStockMovement.count()),
      ).resolves.toBe(3);

      const correctionMapping = { ...mapping, reason: "Reason" };
      const correction = `Code;Warehouse;Qty;Reason\n${variantSku};${warehouse};9;Stock count`;
      const beforeMovement = await preview(
        "stockCorrections",
        correctionMapping,
        correction,
      );
      expect(beforeMovement.rows).toMatchObject([
        {
          changes: expect.arrayContaining([
            { field: "quantity", before: "12", after: "9" },
            { field: "movementQuantity", before: null, after: "-3" },
          ]),
        },
      ]);
      const position = await project.run((tx) =>
        tx.financeStockItem.findFirstOrThrow({
          where: { articleId: variantId, location: warehouse },
        }),
      );
      await okay(
        post(`/inventory/items/${position.id}/movements`, {
          externalKey: "synthetic-between-preview-and-apply",
          kind: "receipt",
          delta: 1,
          reason: "Test receipt",
        }),
      );
      expect(
        (await apply(beforeMovement.previewId, correction)).statusCode,
      ).toBe(409);
      const afterMovement = await preview(
        "stockCorrections",
        correctionMapping,
        correction,
      );
      await okay(apply(afterMovement.previewId, correction));
      await expect(
        project.run((tx) =>
          tx.financeStockItem.findUnique({ where: { id: position.id } }),
        ),
      ).resolves.toMatchObject({ onHand: 9 });
      await expect(
        project.run((tx) => tx.financeStockMovement.count()),
      ).resolves.toBe(5);
    });

    it("stages both price datasets without publishing and uses native owner approvals", async () => {
      await okay(
        post("/sales/pricing/lists/publish", {
          listId: randomUUID(),
          requestId: randomUUID(),
          expectedVersion: null,
          code: "CSV-EUR",
          name: "CSV EUR Sales",
          standard: true,
          currency: "EUR",
          validFrom,
          validUntil: null,
          archived: false,
        }),
      );
      const supplier = await okay<{ id: string }>(
        post("/purchasing/suppliers", {
          partnerName: "Synthetic CSV supplier",
        }),
      );
      const source = await okay<{ id: string }>(
        post(`/purchasing/suppliers/${supplier.id}/sources`, {
          articleId: variantId,
          supplierSku: "CSV-SUP-VARIANT",
        }),
      );
      const mapping = {
        sku: "Code",
        currency: "Curr",
        unit: "Unit",
        net: "Net",
        validFrom: "Start",
      };
      const salesCsv = `Code;Curr;Unit;Net;Start;List\n${variantSku};EUR;piece;12,50;${validFrom};CSV-EUR`;
      const purchaseCsv = `Code;Curr;Unit;Net;Start;Supplier\n${variantSku};EUR;piece;7,75;${validFrom};${supplier.id}`;
      const salesPreview = await preview(
        "salePrices",
        { ...mapping, listCode: "List" },
        salesCsv,
      );
      const purchasePreview = await preview(
        "purchasePrices",
        { ...mapping, supplierOrbitId: "Supplier" },
        purchaseCsv,
      );
      expect(salesPreview.counts.new, JSON.stringify(salesPreview.rows)).toBe(
        1,
      );
      expect(
        purchasePreview.counts.new,
        JSON.stringify(purchasePreview.rows),
      ).toBe(1);
      await okay(apply(salesPreview.previewId, salesCsv));
      await okay(apply(purchasePreview.previewId, purchaseCsv));

      const staged = await project.run((tx) =>
        tx.pricingChangeSet.findMany({
          select: {
            owner: true,
            id: true,
            fingerprint: true,
            actionId: true,
            phase: true,
          },
          orderBy: { owner: "asc" },
        }),
      );
      expect(staged).toMatchObject([
        { owner: "purchasing", phase: "staged" },
        { owner: "sales", phase: "staged" },
      ]);
      expect(await project.run((tx) => tx.salesPriceRule.count())).toBe(0);
      expect(await project.run((tx) => tx.purchasingSourcePrice.count())).toBe(
        0,
      );

      for (const { owner, id, fingerprint } of staged) {
        const base =
          owner === "sales"
            ? "/sales/pricing/price-changes"
            : "/purchasing/price-changes";
        const attempted = await post(`${base}/${id}/run`, {
          fingerprint,
          expectedVersion: 1,
          requestId: randomUUID(),
        });
        expect(attempted.statusCode).toBe(409);
        const accepted = await okay<{ version: number }>(
          post(`${base}/${id}/decision`, {
            fingerprint,
            decision: "approve",
            reason: "Synthetic approval",
          }),
        );
        const result = await okay<{ phase: string }>(
          post(`${base}/${id}/run`, {
            fingerprint,
            expectedVersion: accepted.version,
            requestId: randomUUID(),
          }),
        );
        expect(result.phase).toBe("completed");
      }
      await expect(
        project.run((tx) => tx.salesPriceRuleRevision.findFirst()),
      ).resolves.toMatchObject({ amountMicros: 12_500_000n });
      await expect(
        project.run((tx) =>
          tx.purchasingSourcePrice.findFirst({
            where: { sourceId: source.id },
          }),
        ),
      ).resolves.toMatchObject({ netMicros: 7_750_000n });
      for (const [dataset, foreignKey, oldNet, newNet] of [
        ["salePrices", "listCode", "12.500000", "13.250000"],
        ["purchasePrices", "supplierNumber", "7.750000", "8.500000"],
      ] as const) {
        const fields = [
          "sku",
          "currency",
          "unit",
          "net",
          "validFrom",
          foreignKey,
        ];
        const exported = await post(`${prefix}/export`, { dataset, fields });
        expect(exported.statusCode, exported.body).toBe(200);
        expect(exported.body).toContain(oldNet);
        const roundTrip = Object.fromEntries(
          fields.map((field) => [field, field]),
        );
        const replay = await preview(dataset, roundTrip, exported.body);
        expect(replay.rows).toMatchObject([{ status: "unchanged" }]);
        const revised = await preview(
          dataset,
          roundTrip,
          exported.body.replace(oldNet, newNet),
        );
        expect(revised.rows).toMatchObject([
          {
            status: "update",
            changes: [{ field: "net", before: oldNet, after: newNet }],
          },
        ]);
      }
    });
  },
);
