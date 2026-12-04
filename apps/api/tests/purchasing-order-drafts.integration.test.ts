import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { z } from "zod";
import type { orderDraft } from "../../../packages/schemas/src/purchasing-order-drafts.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import type {
  SourcePrice,
  Supplier,
} from "../../../packages/schemas/src/purchasing.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing sourced order drafts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let otherProjectId: string;
    const accounts = new Map<string, { id: string; cookie: string }>();

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      actor = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }
    async function success<T>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function failure(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "false",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const grant = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === workspaceId
          ? {
              ...grant,
              modulesAllowed: new Set([...grant.modulesAllowed!, "purchasing"]),
              license: {
                ...grant.license!,
                modules: { ...grant.license!.modules, purchasing: "active" },
              },
            }
          : grant,
      );
      app = await buildServer();
      for (const [index, role] of ["owner", "viewer"].entries()) {
        const email = `ap02-purchase-draft-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic purchase draft ${role}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 15}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((v) => v!.split(";")[0])
            .join("; "),
        });
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic purchase-draft organization",
            members: {
              create: [...accounts].map(([role, { id }]) => ({
                userId: id,
                role,
              })),
            },
          },
        })
      ).id;
      async function createProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: { userId: accounts.get("viewer")!.id, role: "viewer" },
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["purchasing", "inventory", "finance"].map((moduleId) => ({
              workspaceId,
              projectId: id,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        return id;
      }
      projectId = await createProject("Order draft pilot");
      otherProjectId = await createProject("Sibling order drafts");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      setEntitlementsResolver();
      vi.unstubAllEnvs();
    });

    it("creates a scoped idempotent draft from real price, unit, term and localized description snapshots", async () => {
      const supplierIdentity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic supplier",
            normalizedName: "synthetic supplier",
          },
        }),
      );
      const { id: supplierId } = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", {
          partnerId: supplierIdentity.id,
        }),
      );
      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-1",
          name: "Synthetic component",
          baseUnitCode: "piece",
          activate: true,
          content: [
            {
              locale: "en",
              fields: { purchaseDescription: "Purchase-only wording A" },
            },
          ],
        }),
      );
      const { id: sourceId, version } = await success<{
        id: string;
        version: number;
      }>(
        request("POST", `/purchasing/suppliers/${supplierId}/sources`, {
          articleId,
          supplierSku: "000DRAFT01",
        }),
      );
      const pricePath = `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`;
      const price = await success<SourcePrice>(
        request("POST", pricePath, {
          version,
          currency: "EUR",
          unitCode: "piece",
          net: "12.345",
          validFrom: "2026-01-01",
        }),
      );
      const { id: paymentTermId } = await success<{ id: string }>(
        request("POST", "/finance/payment-conditions", {
          code: "AP02-DRAFT",
          kind: "term",
          name: "Draft net 30",
          dueDays: 30,
          discount: null,
          validFrom: null,
          validUntil: null,
        }),
      );
      const input = {
        requestId: randomUUID(),
        supplierId,
        currency: "EUR",
        priceOn: "2026-12-01",
        language: "en",
        paymentTermId,
        lines: [
          {
            sourceId,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "2.5",
          },
        ],
      };
      const draftPath = "/purchasing/order-drafts";
      type Draft = { id: string; supplierId: string; lines: unknown[] };
      const [draft, replay] = await Promise.all([
        success<Draft>(request("POST", draftPath, input)),
        success<Draft>(request("POST", draftPath, input)),
      ]);
      expect(replay).toEqual(draft);
      expect(draft).toMatchObject({
        supplierId,
        contentLanguage: "en",
        paymentTerm: { id: paymentTermId, name: "Draft net 30", dueDays: 30 },
        lines: [
          {
            articleId,
            sourceId,
            articleSku: "AP02-DRAFT-1",
            supplierSku: "000DRAFT01",
            quantity: "2.500000",
            description: "Purchase-only wording A",
            price,
          },
        ],
      });
      expect(draft).not.toHaveProperty("requestHash");
      const { items, total } = await success<{ items: Draft[]; total: number }>(
        request(
          "GET",
          `${draftPath}?articleId=${articleId}&supplierId=${supplierId}&pageSize=1`,
        ),
      );
      expect(items).toMatchObject([{ id: draft.id }]);
      expect(total).toBe(1);
      await failure(
        request(
          "GET",
          `${draftPath}/${draft.id}`,
          undefined,
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", `${draftPath}/${draft.id}`, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", draftPath, {
          ...input,
          lines: [{ ...input.lines[0], quantity: "3" }],
        }),
        409,
        "RETRY_CONFLICT",
      );
      await success(
        request("POST", pricePath, {
          version: price.sourceVersion,
          currency: "EUR",
          unitCode: "piece",
          net: "22",
          validFrom: "2026-01-01",
        }),
      );
      await failure(
        request("POST", draftPath, { ...input, requestId: randomUUID() }),
        409,
        "VERSION_CONFLICT",
      );
      expect(await success(request("GET", `${draftPath}/${draft.id}`))).toEqual(
        draft,
      );
      const sideEffects = await scoped(workspaceId, projectId, async (tx) => ({
        stock: await tx.financeStockMovement.count({ where: { projectId } }),
        invoices: await tx.financeInvoice.count({ where: { projectId } }),
        drafts: await tx.purchasingOrderDraft.count({ where: { projectId } }),
      }));
      expect(sideEffects).toEqual({ stock: 0, invoices: 0, drafts: 1 });
    });

    it("enforces order quantities, compares and freezes discounts and tier prices and rejects a superseded draft", async () => {
      const identity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic tier supplier",
            normalizedName: "synthetic tier supplier",
          },
        }),
      );
      const { id: supplierId } = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", { partnerId: identity.id }),
      );
      const article = await success<{ id: string; version: number }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-TIERS",
          name: "Synthetic tier component",
          baseUnitCode: "piece",
          location: "Tier fixture bay",
          activate: true,
        }),
      );
      const unitCode = "draft-tier-carton";
      await success(
        request("POST", "/inventory/units", {
          code: unitCode,
          label: "Draft tier carton",
          dimension: "package",
        }),
      );
      await success(
        request("PATCH", `/inventory/articles/${article.id}`, {
          version: article.version,
          units: [
            { unitCode, roles: ["purchase"], numerator: "6", denominator: "1" },
          ],
        }),
      );
      const supplierPath = `/purchasing/suppliers/${supplierId}/sources`;
      const { id: sourceId, version } = await success<{
        id: string;
        version: number;
      }>(
        request("POST", supplierPath, {
          articleId: article.id,
          supplierSku: "000TIER02",
        }),
      );
      const pricePath = `${supplierPath}/${sourceId}/prices`;
      const pricing = {
        unitCode,
        currency: "EUR",
        net: "17.123456",
        validFrom: "2026-02-01",
        validUntil: "2026-12-01",
        conditions: {
          minOrderQuantity: "1.5",
          orderMultiple: "0.5",
          tiers: [
            { minQuantity: "2.5", net: "11.200001" },
            { minQuantity: "5", net: "9.000009" },
          ],
          discountTiers: [
            { minQuantity: "1.5", basisPoints: 500 },
            { minQuantity: "2", basisPoints: 1250 },
          ],
        },
      };
      const price = await success<SourcePrice>(
        request("POST", pricePath, { ...pricing, version }),
      );
      const path = "/purchasing/order-drafts";
      const goodRequestId = randomUUID();
      const draftInput = (
        quantity: string,
        priceOn = "2026-12-01",
        requestId = randomUUID(),
      ) => ({
        requestId,
        supplierId,
        currency: "EUR",
        priceOn,
        lines: [
          {
            sourceId,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode,
            quantity,
          },
        ],
      });

      await failure(
        request("POST", path, draftInput("1", undefined, goodRequestId)),
        422,
        "PURCHASE_MINIMUM_QUANTITY",
      );
      await failure(
        request("POST", path, draftInput("2.25")),
        422,
        "PURCHASE_ORDER_MULTIPLE",
      );
      await failure(
        request("POST", path, draftInput("2.5", "2026-12-02")),
        409,
        "SOURCE_PRICE_CHANGED",
      );

      const boundaryInput = draftInput("2.5", undefined, goodRequestId);
      type Draft = {
        id: string;
        lines: Array<{ quantity: string; price: SourcePrice }>;
      };
      const boundary = await success<Draft>(
        request("POST", path, boundaryInput),
      );
      const discountInput = draftInput("2");
      const discounted = await success<Draft>(
        request("POST", path, discountInput),
      );
      const stale = await success<Draft>(
        request("POST", path, draftInput("1.5")),
      );
      expect(boundary.lines).toMatchObject([
        {
          quantity: "2.500000",
          price: {
            id: price.id,
            net: "11.200001",
            appliedTierMinimum: "2.500000",
            validUntil: pricing.validUntil,
            conditions: {
              minOrderQuantity: "1.500000",
              orderMultiple: "0.500000",
            },
          },
        },
      ]);
      expect(
        boundary.lines[0]!.price.appliedDiscountBasisPoints,
      ).toBeUndefined();
      expect(discounted.lines[0]!.price).toMatchObject({
        net: "14.983024",
        appliedDiscountMinimum: "2.000000",
        appliedDiscountBasisPoints: 1250,
      });
      expect(stale.lines[0]!.price).toMatchObject({
        appliedDiscountMinimum: "1.500000",
        appliedDiscountBasisPoints: 500,
      });
      const compared = await success(
        request(
          "GET",
          `/purchasing/articles/${article.id}/price-comparison?quantity=12&currency=EUR&asOf=2026-12-01`,
        ),
      );
      expect(compared).toMatchObject({
        items: [
          {
            sourceId,
            quote: {
              unitCode,
              orderQuantity: "2.000000",
              unitNet: "14.983024",
              totalNet: "29.966048",
              appliedDiscountMinimum: "2.000000",
              appliedDiscountBasisPoints: 1250,
            },
          },
        ],
      });

      const approval = {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic tier consignee",
          street: "7 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      };
      const issue = `${path}/${boundary.id}/issue`;
      const order = await success<PurchaseOrder>(
        request("POST", issue, approval),
      );
      expect(order.lines).toMatchObject([
        {
          orderedBaseQuantity: 15,
          price: boundary.lines[0]!.price,
        },
      ]);

      const discountIssue = `${path}/${discounted.id}/issue`;
      const discountApproval = { ...approval, requestId: randomUUID() };
      const discountOrder = await success<PurchaseOrder>(
        request("POST", discountIssue, discountApproval),
      );
      expect(discountOrder.lines).toMatchObject([
        {
          orderedBaseQuantity: 12,
          price: discounted.lines[0]!.price,
        },
      ]);

      await success(
        request("POST", pricePath, {
          ...pricing,
          version: price.sourceVersion,
          conditions: { ...pricing.conditions, minOrderQuantity: "3" },
        }),
      );
      await failure(
        request("POST", `${path}/${stale.id}/issue`, {
          ...approval,
          requestId: randomUUID(),
        }),
        409,
        "SOURCE_PRICE_CHANGED",
      );
      expect(await success(request("POST", path, boundaryInput))).toEqual(
        boundary,
      );
      expect(await success(request("POST", issue, approval))).toEqual(order);
      expect(
        await success(request("POST", discountIssue, discountApproval)),
      ).toEqual(discountOrder);
      expect(
        await success(request("GET", `/purchasing/orders/${discountOrder.id}`)),
      ).toEqual(discountOrder);
      expect(
        await success(request("GET", `/purchasing/orders/${order.id}`)),
      ).toEqual(order);
      expect(await success(request("GET", `${path}/${stale.id}`))).toEqual(
        stale,
      );
      const persisted = await scoped(workspaceId, projectId, async (tx) => ({
        drafts: await tx.purchasingOrderDraft.count({ where: { supplierId } }),
        orders: await tx.purchasingOrder.count({ where: { supplierId } }),
      }));
      expect(persisted).toEqual({ drafts: 3, orders: 2 });
    });

    it("inherits the supplier currency, honors manual selections and preserves draft history", async () => {
      const suppliers = "/purchasing/suppliers";
      const drafts = "/purchasing/order-drafts";
      const identity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic currency supplier",
            normalizedName: "synthetic currency supplier",
          },
        }),
      );
      const registration = { partnerId: identity.id };
      await failure(
        request("POST", suppliers, {
          ...registration,
          defaultPurchaseCurrency: "ZZZ",
        }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const supplier = await success<Supplier>(
        request("POST", suppliers, {
          ...registration,
          defaultPurchaseCurrency: " chf ",
        }),
      );
      expect(supplier.defaultPurchaseCurrency).toBe("CHF");
      const supplierPath = `${suppliers}/${supplier.id}`;
      expect(
        await success<Supplier>(
          request("GET", supplierPath, undefined, "viewer"),
        ),
      ).toMatchObject({ defaultPurchaseCurrency: "CHF" });
      await failure(
        request("PATCH", supplierPath, {
          version: supplier.version,
          defaultPurchaseCurrency: "ZZZ",
        }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPurchaseCurrency: "EUR" },
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPurchaseCurrency: "EUR" },
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );

      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-CURRENCY",
          name: "Synthetic currency component",
          baseUnitCode: "piece",
          location: "Currency fixture bay",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", `${supplierPath}/sources`, {
          articleId,
          supplierSku: "CH-0001",
        }),
      );
      const sourcePath = `${supplierPath}/sources/${source.id}`;
      const options = `${sourcePath}/price-options`;
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: "CHF",
        currencies: expect.arrayContaining(["CHF", "EUR"]),
      });
      await failure(
        request("GET", options, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", options, undefined, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );

      const basePrice = { unitCode: "piece", validFrom: "2026-01-01" };
      const chf = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          ...basePrice,
          version: source.version,
          currency: "CHF",
          net: "12.123456",
        }),
      );
      const eur = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          ...basePrice,
          version: chf.sourceVersion,
          currency: "EUR",
          net: "19.654321",
        }),
      );
      const draftInput = (price: SourcePrice) => ({
        requestId: randomUUID(),
        supplierId: supplier.id,
        priceOn: "2026-12-01",
        lines: [
          {
            sourceId: source.id,
            expectedSourceVersion: eur.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "1.25",
          },
        ],
      });
      const automatic = { ...draftInput(chf), expectedDefaultCurrency: "CHF" };
      type Draft = z.output<typeof orderDraft>;
      await failure(
        request("POST", drafts, automatic, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", drafts, automatic, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );
      const [inherited, duplicate] = await Promise.all([
        success<Draft>(request("POST", drafts, automatic)),
        success<Draft>(request("POST", drafts, automatic)),
      ]);
      expect(inherited).toMatchObject({
        currency: "CHF",
        defaultCurrencySupplierVersion: supplier.version,
        lines: [{ price: { id: chf.id, currency: "CHF", net: "12.123456" } }],
      });
      expect(duplicate).toEqual(inherited);
      await failure(
        request("POST", drafts, { ...draftInput(chf), currency: "EUR" }),
        409,
        "SOURCE_PRICE_CHANGED",
      );
      await failure(
        request("POST", drafts, { ...draftInput(chf), currency: "ZZZ" }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const manualInput = {
        ...draftInput(eur),
        currency: " eur ",
        expectedDefaultCurrency: "GBP",
      };
      const manual = await success<Draft>(request("POST", drafts, manualInput));
      expect(manual).toMatchObject({
        currency: "EUR",
        lines: [{ price: { id: eur.id, currency: "EUR", net: "19.654321" } }],
      });
      expect(manual).not.toHaveProperty("defaultCurrencySupplierVersion");

      const changed = await success<Supplier>(
        request("PATCH", supplierPath, {
          version: supplier.version,
          defaultPurchaseCurrency: "EUR",
        }),
      );
      expect(changed.defaultPurchaseCurrency).toBe("EUR");
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: "EUR",
      });
      await failure(
        request("POST", drafts, {
          ...draftInput(chf),
          expectedDefaultCurrency: "CHF",
        }),
        409,
        "PURCHASE_DEFAULT_CURRENCY_CHANGED",
      );
      const current = await success<Draft>(
        request("POST", drafts, draftInput(eur)),
      );
      expect(current).toMatchObject({
        currency: "EUR",
        defaultCurrencySupplierVersion: changed.version,
        lines: [{ price: { id: eur.id } }],
      });

      const cleared = await success<Supplier>(
        request("PATCH", supplierPath, {
          version: changed.version,
          defaultPurchaseCurrency: null,
        }),
      );
      expect(cleared.defaultPurchaseCurrency).toBeNull();
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: null,
      });
      await failure(
        request("POST", drafts, {
          ...draftInput(eur),
          expectedDefaultCurrency: "EUR",
        }),
        409,
        "PURCHASE_DEFAULT_CURRENCY_CHANGED",
      );
      await failure(
        request("POST", drafts, draftInput(eur)),
        422,
        "PURCHASE_CURRENCY_REQUIRED",
      );
      expect(
        await success(request("GET", `${drafts}/${inherited.id}`)),
      ).toEqual(inherited);
      expect(await success(request("POST", drafts, automatic))).toEqual(
        inherited,
      );
      expect(await success(request("POST", drafts, manualInput))).toEqual(
        manual,
      );
      await failure(
        request("POST", drafts, { ...automatic, currency: "CHF" }),
        409,
        "RETRY_CONFLICT",
      );
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingOrderDraft.count({ where: { supplierId: supplier.id } }),
        ),
      ).toBe(3);
    });
  },
);
